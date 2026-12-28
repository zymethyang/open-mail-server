import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const APP_START_TIMEOUT_MS = 30000;
const HEALTH_CHECK_INTERVAL_MS = 500;
const HEALTH_ENDPOINT = "http://127.0.0.1:443/health";

async function waitForHealth() {
  const startTime = Date.now();
  
  while (Date.now() - startTime < APP_START_TIMEOUT_MS) {
    try {
      const response = await fetch(HEALTH_ENDPOINT);
      if (response.ok) {
        return;
      }
    } catch {
      // Server not ready yet
    }
    
    await new Promise((resolve) => setTimeout(resolve, HEALTH_CHECK_INTERVAL_MS));
  }
  
  throw new Error(`App did not become healthy within ${APP_START_TIMEOUT_MS}ms`);
}

async function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const process = spawn(command, args, { stdio: "inherit", shell: true });
    process.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} failed with code ${code}`));
    });
  });
}

async function main() {
  // Check if app is built
  const distPath = "dist/application.js";
  if (!existsSync(distPath)) {
    console.log("Building app...");
    await runCommand("tsc", []);
    await runCommand("tsc", ["-p", "tsconfig.web.json"]);
  } else {
    console.log("App already built, skipping build...");
  }
  
  console.log("Starting app on port 443...");
  const appProcess = spawn("node", [distPath], {
    env: {
      ...process.env,
      OPEN_MAIL_HTTP: "true"
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: false
  });
  
  // Capture output for debugging
  let output = "";
  appProcess.stdout?.on("data", (data) => {
    output += data.toString();
  });
  appProcess.stderr?.on("data", (data) => {
    output += data.toString();
  });
  
  try {
    await waitForHealth();
    console.log("App is healthy, starting E2E tests...");
    
    // Run Playwright tests using the local binary
    const playwrightBin = path.join("node_modules", ".bin", "playwright.cmd");
    const testProcess = spawn(playwrightBin, ["test"], {
      stdio: "inherit",
      env: {
        ...process.env,
        E2E_BASE_URL: "http://127.0.0.1:443"
      },
      shell: true
    });
    
    const exitCode = await new Promise((resolve) => {
      testProcess.on("exit", (code) => resolve(code || 0));
    });
    
    // Stop the app
    console.log("Stopping app...");
    appProcess.kill("SIGTERM");
    
    // Wait for graceful shutdown
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        appProcess.kill("SIGKILL");
        resolve();
      }, 5000);
      
      appProcess.on("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    
    if (exitCode !== 0) {
      console.error("\nApp output:\n", output);
      process.exit(exitCode);
    }
    
    console.log("E2E tests completed successfully!");
  } catch (error) {
    console.error("Error:", error);
    console.error("\nApp output:\n", output);
    appProcess.kill("SIGKILL");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});