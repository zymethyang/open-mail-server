import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../support/webConsole.js";
import {
  jsonRpcNotification,
  jsonRpcRequest,
  mcpPost,
  mcpRequestWithoutBody,
  mcpToolCall,
  type McpCredentials
} from "../../support/mcpClient.js";
import { mcpToolCatalog } from "../../../src/components/mcp/index.js";

const credentials: McpCredentials = { address: "ada@acme.test", password: "correct-horse" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

describe("MCP protocol (Streamable HTTP subset)", () => {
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
  });

  after(async () => {
    await consoleServer.stop();
  });

  it("completes the initialize handshake and reports server info", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", { protocolVersion: "2025-03-26" }));
    assert.equal(response.status, 200);
    const result = record(response.payload.result);
    assert.equal(result.protocolVersion, "2025-03-26");
    assert.equal(record(result.serverInfo).name, "open-mail-server");
    assert.ok(record(result.capabilities).tools);
  });

  it("echoes a supported older protocol version and falls back to the latest for unknown ones", async () => {
    const older = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", { protocolVersion: "2024-11-05" }));
    assert.equal(record(record(older.payload).result).protocolVersion, "2024-11-05");
    const unknown = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", { protocolVersion: "1999-01-01" }));
    assert.equal(record(record(unknown.payload).result).protocolVersion, "2025-03-26");
    const missing = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("initialize", {}));
    assert.equal(record(record(missing.payload).result).protocolVersion, "2025-03-26");
  });

  it("accepts notifications with 202 and no body", async () => {
    const initialized = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcNotification("notifications/initialized"));
    assert.equal(initialized.status, 202);
    assert.equal(initialized.text, "");
    const unknownNotification = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcNotification("notifications/whatever"));
    assert.equal(unknownNotification.status, 202);
  });

  it("answers ping with an empty result", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("ping"));
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.result, {});
  });

  it("lists the full tool catalog covering all eight tool groups", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("tools/list"));
    assert.equal(response.status, 200);
    const tools = Array.isArray(response.payload.result) ? [] : (record(response.payload.result).tools as unknown[]);
    assert.ok(Array.isArray(tools));
    const names = tools.map((tool) => record(tool).name);
    assert.deepEqual(names.sort(), [
      "create_draft",
      "create_folder",
      "delete_folder",
      "list_drafts",
      "list_folders",
      "list_messages",
      "mark_messages",
      "read_message",
      "search_messages",
      "send_message"
    ]);
    for (const tool of tools) {
      const definition = record(tool);
      assert.ok(typeof definition.description === "string" && definition.description.length > 0, String(definition.name));
      assert.ok(definition.inputSchema);
    }
    assert.equal(tools.length, mcpToolCatalog.length);
  });

  it("returns a JSON-RPC method-not-found error for unknown methods", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("resources/list"));
    assert.equal(response.status, 200);
    const error = record(response.payload.error);
    assert.equal(error.code, -32601);
    assert.match(String(error.message), /Method not found/);
  });

  it("returns a parse error with 400 for invalid JSON", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, "{not json");
    assert.equal(response.status, 400);
    assert.equal(record(response.payload.error).code, -32700);
  });

  it("rejects batch arrays and malformed envelopes with 400 invalid-request", async () => {
    const batch = await mcpPost(consoleServer.baseUrl, credentials, [jsonRpcRequest("ping")]);
    assert.equal(batch.status, 400);
    assert.equal(record(batch.payload.error).code, -32600);
    const wrongVersion = await mcpPost(consoleServer.baseUrl, credentials, { jsonrpc: "1.0", id: 1, method: "ping" });
    assert.equal(wrongVersion.status, 400);
    const missingMethod = await mcpPost(consoleServer.baseUrl, credentials, { jsonrpc: "2.0", id: 1 });
    assert.equal(missingMethod.status, 400);
  });

  it("rejects tools/call without a tool name and for unknown tools with -32602", async () => {
    const noName = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("tools/call", { arguments: {} }));
    assert.equal(noName.status, 200);
    assert.equal(record(noName.payload.error).code, -32602);
    const unknownTool = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("tools/call", { name: "delete_everything", arguments: {} }));
    assert.equal(unknownTool.status, 200);
    const error = record(unknownTool.payload.error);
    assert.equal(error.code, -32602);
    assert.match(String(error.message), /Unknown tool/);
  });

  it("rejects non-object tools/call arguments with -32602", async () => {
    const response = await mcpPost(consoleServer.baseUrl, credentials, jsonRpcRequest("tools/call", { name: "list_folders", arguments: ["nope"] }));
    assert.equal(response.status, 200);
    assert.equal(record(response.payload.error).code, -32602);
  });

  it("returns 405 with Allow: POST for GET and DELETE because the server is stateless", async () => {
    const get = await mcpRequestWithoutBody(consoleServer.baseUrl, "GET", credentials);
    assert.equal(get.status, 405);
    assert.equal(get.headers.get("allow"), "POST");
    const del = await mcpRequestWithoutBody(consoleServer.baseUrl, "DELETE", credentials);
    assert.equal(del.status, 405);
  });

  it("executes a simple tool call and returns JSON text content", async () => {
    const view = await mcpToolCall(consoleServer.baseUrl, credentials, "list_folders", {});
    assert.equal(view.status, 200);
    assert.equal(view.isError, false);
    const folders = Array.isArray(view.data?.folders) ? view.data!.folders : [];
    assert.ok(folders.length >= 5);
  });

  it("reports tool failures as isError results, not HTTP errors", async () => {
    const view = await mcpToolCall(consoleServer.baseUrl, credentials, "list_messages", { folder: "no-such-folder" });
    assert.equal(view.status, 200);
    assert.equal(view.isError, true);
    assert.ok(view.data === null || typeof view.data === "object");
    const textContent = Array.isArray(record(view.payload.result).content)
      ? (record(view.payload.result).content as Array<Record<string, unknown>>)[0]
      : null;
    assert.match(String(record(textContent).text), /Unknown folder/);
  });
});