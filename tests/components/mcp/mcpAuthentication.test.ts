import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../support/webConsole.js";
import { jsonRpcRequest, mcpPost, type McpCredentials } from "../../support/mcpClient.js";
import { parseBasicAuthorizationHeader } from "../../../src/components/mcp/index.js";
import { signInAttemptLimit } from "../../../src/components/signIn/constants/signInLimits.js";

const administrator: McpCredentials = { address: "ada@acme.test", password: "correct-horse" };
const member: McpCredentials = { address: "bea@acme.test", password: "member-horse" };

function encodeCredentials(address: string, password: string): string {
  return Buffer.from(`${address}:${password}`, "utf8").toString("base64");
}

describe("MCP authentication", () => {
  let consoleServer: RunningWebConsole;

  before(async () => {
    consoleServer = await startWebConsole();
    const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "correct-horse"
    });
    assert.equal(setup.status, 201);
    const created = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
      setup.cookieHeader
    );
    assert.equal(created.status, 201);
    const throttled = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "tim@acme.test", displayName: "Tim Member", password: "tim-horse-123" },
      setup.cookieHeader
    );
    assert.equal(throttled.status, 201);
    const disabled = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "cam@acme.test", displayName: "Cam Member", password: "cam-horse-123" },
      setup.cookieHeader
    );
    assert.equal(disabled.status, 201);
    const turnedOff = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes/access",
      { address: "cam@acme.test", disabled: true },
      setup.cookieHeader
    );
    assert.equal(turnedOff.status, 200);
  });

  after(async () => {
    await consoleServer.stop();
  });

  it("parses standard Basic credentials from the full header value", () => {
    const parsed = parseBasicAuthorizationHeader(`Basic ${encodeCredentials("ada@acme.test", "correct-horse")}`);
    assert.deepEqual(parsed, { address: "ada@acme.test", password: "correct-horse" });
  });

  it("accepts a lowercase scheme and passwords that contain colons", () => {
    const parsed = parseBasicAuthorizationHeader(`basic ${encodeCredentials("ada@acme.test", "pass:word:extra")}`);
    assert.deepEqual(parsed, { address: "ada@acme.test", password: "pass:word:extra" });
  });

  it("rejects headers without a scheme, without a colon separator, and empty ones", () => {
    assert.equal(parseBasicAuthorizationHeader("Bearer some-token"), null);
    assert.equal(parseBasicAuthorizationHeader(`Basic ${Buffer.from("noseparator").toString("base64")}`), null);
    assert.equal(parseBasicAuthorizationHeader(""), null);
    assert.equal(parseBasicAuthorizationHeader("Basic "), null);
  });

  it("rejects requests without credentials with 401 and a Basic challenge", async () => {
    const response = await mcpPost(consoleServer.baseUrl, null, jsonRpcRequest("initialize", { protocolVersion: "2025-03-26" }));
    assert.equal(response.status, 401);
    assert.match(String(response.headers.get("www-authenticate")), /^Basic realm="/);
    assert.equal(record(response.payload).error, "Authentication required");
  });

  it("rejects malformed and wrong-scheme credentials with 401", async () => {
    const bearer = await fetch(`${consoleServer.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer not-basic" },
      body: JSON.stringify(jsonRpcRequest("initialize", {}))
    });
    assert.equal(bearer.status, 401);
    const garbage = await mcpPost(consoleServer.baseUrl, null, jsonRpcRequest("initialize", {}), {
      Authorization: "Basic ~~~not-base64~~~"
    });
    assert.equal(garbage.status, 401);
  });

  it("rejects wrong passwords and unknown mailboxes with 401", async () => {
    const wrongPassword = await mcpPost(consoleServer.baseUrl, { address: "ada@acme.test", password: "wrong-horse" }, jsonRpcRequest("initialize", {}));
    assert.equal(wrongPassword.status, 401);
    const unknown = await mcpPost(consoleServer.baseUrl, { address: "ghost@acme.test", password: "correct-horse" }, jsonRpcRequest("initialize", {}));
    assert.equal(unknown.status, 401);
  });

  it("rejects disabled mailboxes with 401", async () => {
    const response = await mcpPost(consoleServer.baseUrl, { address: "cam@acme.test", password: "cam-horse-123" }, jsonRpcRequest("initialize", {}));
    assert.equal(response.status, 401);
  });

  it("accepts valid mailbox credentials for every role", async () => {
    for (const credentials of [administrator, member]) {
      const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", { protocolVersion: "2025-03-26" }));
      assert.equal(response.status, 200);
      assert.equal(record(record(response.payload).result).serverInfo !== undefined, true);
    }
  });

  it("normalizes the address before verifying credentials", async () => {
    const response = await mcpPost(consoleServer.baseUrl, { address: "  ADA@Acme.TEST ", password: "correct-horse" }, jsonRpcRequest("initialize", {}));
    assert.equal(response.status, 200);
  });

  it("blocks repeated failed attempts with 429 after the sign-in limit", async () => {
    const credentials = { address: "tim@acme.test", password: "wrong-password" };
    for (let attempt = 0; attempt < signInAttemptLimit; attempt += 1) {
      const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", {}));
      assert.equal(response.status, 401, `attempt ${attempt + 1}`);
    }
    const blocked = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", {}));
    assert.equal(blocked.status, 429);
  });
});

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}