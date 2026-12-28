import { ConsoleBrowser } from "../../support/consoleBrowser.js";

export function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function waitFor(
  browser: ConsoleBrowser,
  description: string,
  expression: string,
  timeoutMilliseconds = 20000
): Promise<string> {
  const started = Date.now();
  let latest = "";
  while (Date.now() - started < timeoutMilliseconds) {
    const value = await browser.script(expression);
    latest = typeof value === "string" ? value : "";
    if (latest && latest !== "waiting") {
      return latest;
    }
    await delay(100);
  }
  throw new Error(`${description}. The page reported ${latest || "nothing"}`);
}