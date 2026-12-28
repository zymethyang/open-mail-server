import type http from "node:http";
import { HttpError } from "../../httpError/index.js";
import {
  latestMcpProtocolVersion,
  maximumMcpRequestBytes,
  mcpAuthenticationRealm,
  mcpServerName,
  mcpServerVersion,
  supportedMcpProtocolVersions
} from "../constants/mcpServerConstants.js";
import { authenticateMcpRequest } from "../auth/mcpBasicAuthentication.js";
import { McpErrorCode } from "../enums/mcpErrorCode.js";
import { McpJsonRpcMethod } from "../enums/mcpJsonRpcMethod.js";
import { assertNoForeignMailboxTarget } from "../isolation/mcpMailboxIsolation.js";
import { mcpToolCatalog } from "../tools/mcpToolCatalog.js";
import { McpMailOperations } from "../tools/mcpMailOperations.js";
import { executeMcpToolCall } from "../tools/mcpToolRegistry.js";
import type { McpDependencies } from "../interfaces/mcpDependencies.js";
import type { McpJsonRpcRequest, McpJsonRpcResponse, McpToolCallParams } from "../interfaces/mcpTypes.js";
import type { PublicAccount } from "../../account/interfaces/accountRecord.js";

// Minimal MCP Streamable HTTP server (2025-03-26 specification subset). The server
// is stateless: it assigns no Mcp-Session-Id and requires none, answers single
// JSON-RPC requests with application/json, answers notifications with 202, and
// returns 405 for GET/DELETE because no server-initiated SSE stream is offered.
// Every request is authenticated with HTTP Basic credentials (mailbox address and
// mailbox password), and every tool call operates only on the authenticated
// mailbox. Unexpected errors are rethrown so the web server's error handler logs
// them; authentication, parsing, and isolation errors are written here.
export async function handleMcpRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  dependencies: McpDependencies
): Promise<void> {
  if (request.method !== "POST") {
    writeJson(response, 405, { error: "Method not allowed" }, { Allow: "POST" });
    return;
  }
  const account = await authenticateWithChallenge(request, response, dependencies);
  if (!account) {
    return;
  }
  const body = await readMcpBody(request);
  let message: McpJsonRpcRequest;
  try {
    message = JSON.parse(body) as McpJsonRpcRequest;
  } catch {
    writeJson(response, 400, { jsonrpc: "2.0", id: null, error: { code: McpErrorCode.ParseError, message: "Parse error" } });
    return;
  }
  if (!isRecord(message) || Array.isArray(message)) {
    writeJson(response, 400, invalidRequest(null));
    return;
  }
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    writeJson(response, 400, invalidRequest(requestIdOrNull(message.id)));
    return;
  }
  if (message.id === undefined) {
    response.writeHead(202);
    response.end();
    return;
  }
  if (typeof message.id !== "string" && typeof message.id !== "number") {
    writeJson(response, 400, invalidRequest(null));
    return;
  }
  await dispatchMcpMethod(request, response, message, message.id, account, dependencies);
}

async function dispatchMcpMethod(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  message: McpJsonRpcRequest,
  id: string | number,
  account: PublicAccount,
  dependencies: McpDependencies
): Promise<void> {
  switch (message.method) {
    case McpJsonRpcMethod.Initialize:
      writeJson(response, 200, { jsonrpc: "2.0", id, result: buildInitializeResult(message.params) });
      return;
    case McpJsonRpcMethod.Ping:
      writeJson(response, 200, { jsonrpc: "2.0", id, result: {} });
      return;
    case McpJsonRpcMethod.ToolsList:
      writeJson(response, 200, { jsonrpc: "2.0", id, result: { tools: mcpToolCatalog } });
      return;
    case McpJsonRpcMethod.ToolsCall:
      await dispatchToolCall(request, response, id, message.params, account, dependencies);
      return;
    default:
      writeJson(response, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: McpErrorCode.MethodNotFound, message: `Method not found: ${message.method}` }
      });
  }
}

async function dispatchToolCall(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  id: string | number,
  params: unknown,
  account: PublicAccount,
  dependencies: McpDependencies
): Promise<void> {
  const paramsRecord = isRecord(params) ? (params as McpToolCallParams) : {};
  const toolName = paramsRecord.name;
  if (typeof toolName !== "string" || !toolName.trim()) {
    writeJson(response, 200, { jsonrpc: "2.0", id, error: { code: McpErrorCode.InvalidParams, message: "tools/call requires a tool name" } });
    return;
  }
  const rawArguments = paramsRecord.arguments;
  if (rawArguments !== undefined && (!isRecord(rawArguments) || Array.isArray(rawArguments))) {
    writeJson(response, 200, { jsonrpc: "2.0", id, error: { code: McpErrorCode.InvalidParams, message: "tools/call arguments must be an object" } });
    return;
  }
  const toolArguments = (rawArguments || {}) as Record<string, unknown>;
  // Isolation is enforced before the tool runs: a foreign-mailbox targeting
  // argument is rejected with HTTP 403 (the HttpError propagates to the web
  // server's error handler), never silently ignored.
  assertNoForeignMailboxTarget(toolArguments, account.address);
  const operations = new McpMailOperations(dependencies, account, request.socket.remoteAddress || "");
  const outcome = await executeMcpToolCall(operations, toolName, toolArguments, {
    address: account.address,
    remoteAddress: request.socket.remoteAddress || ""
  });
  if (outcome.kind === "protocolError") {
    writeJson(response, 200, { jsonrpc: "2.0", id, error: { code: outcome.code as number, message: outcome.message || "" } });
    return;
  }
  if (outcome.kind === "toolError") {
    writeJson(response, 200, {
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: outcome.message || "Tool execution failed" }], isError: true }
    });
    return;
  }
  writeJson(response, 200, {
    jsonrpc: "2.0",
    id,
    result: { content: [{ type: "text", text: JSON.stringify(outcome.value, null, 2) }] }
  });
}

async function authenticateWithChallenge(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  dependencies: McpDependencies
): Promise<PublicAccount | null> {
  try {
    return await authenticateMcpRequest(request, dependencies);
  } catch (error) {
    if (error instanceof HttpError) {
      const headers: Record<string, string> = error.statusCode === 401 ? { "WWW-Authenticate": `Basic realm="${mcpAuthenticationRealm}"` } : {};
      writeJson(response, error.statusCode, { error: error.message }, headers);
      return null;
    }
    throw error;
  }
}

function buildInitializeResult(params: unknown): Record<string, unknown> {
  const requestedVersion = isRecord(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : "";
  const protocolVersion = (supportedMcpProtocolVersions as readonly string[]).includes(requestedVersion)
    ? requestedVersion
    : latestMcpProtocolVersion;
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: mcpServerName, version: mcpServerVersion }
  };
}

async function readMcpBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maximumMcpRequestBytes) {
      throw new HttpError(413, "Request is too large");
      }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function invalidRequest(id: string | number | null): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code: McpErrorCode.InvalidRequest, message: "Invalid Request" } };
}

function requestIdOrNull(id: unknown): string | number | null {
  return typeof id === "string" || typeof id === "number" ? id : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function writeJson(
  response: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  response.end(body);
}