import { McpErrorCode } from "../enums/mcpErrorCode.js";
import { McpToolName } from "../enums/mcpToolName.js";
import type { McpToolExecutionOutcome } from "../interfaces/mcpTypes.js";
import { McpMailOperations } from "./mcpMailOperations.js";

type McpToolHandler = (operations: McpMailOperations, toolArguments: Record<string, unknown>) => Promise<unknown>;

interface McpToolCallContext {
  address: string;
  remoteAddress: string;
}

const toolHandlers: Record<McpToolName, McpToolHandler> = {
  [McpToolName.ListFolders]: (operations) => operations.listFolders(),
  [McpToolName.ListMessages]: (operations, toolArguments) => operations.listMessages(toolArguments),
  [McpToolName.ReadMessage]: (operations, toolArguments) => operations.readMessage(toolArguments),
  [McpToolName.SendMessage]: (operations, toolArguments) => operations.sendMessage(toolArguments),
  [McpToolName.SearchMessages]: (operations, toolArguments) => operations.searchMessages(toolArguments),
  [McpToolName.CreateDraft]: (operations, toolArguments) => operations.createDraft(toolArguments),
  [McpToolName.ListDrafts]: (operations, toolArguments) => operations.listDrafts(toolArguments),
  [McpToolName.CreateFolder]: (operations, toolArguments) => operations.createFolder(toolArguments),
  [McpToolName.DeleteFolder]: (operations, toolArguments) => operations.deleteFolder(toolArguments),
  [McpToolName.MarkMessages]: (operations, toolArguments) => operations.markMessages(toolArguments)
};

// MCP-02 fix: known, user-facing failures (repository 4xx messages such as
// "Unknown folder", and send errors already mapped through messageSendError in
// McpMailOperations) are returned as friendly isError tool results. Anything
// unexpected is logged server-side with context (tool name, authenticated
// address, remote address — never credentials) and answered to the client only
// as a generic JSON-RPC internal error, so internals (file paths, stacks,
// delivery-internal text) never reach the caller.
function isExpectedToolError(error: unknown): boolean {
  const statusCode = (error as { statusCode?: unknown })?.statusCode;
  return typeof statusCode === "number" && statusCode >= 400 && statusCode <= 499;
}

// Tool-level failures (bad arguments, unknown folder, missing message) become
// isError tool results so the MCP client can show them to the model. Only
// authentication (401), rate limiting (429), and isolation violations (403) are
// answered at the HTTP layer, and those are checked before this dispatch runs.
export async function executeMcpToolCall(
  operations: McpMailOperations,
  toolName: string,
  toolArguments: Record<string, unknown>,
  context: McpToolCallContext
): Promise<McpToolExecutionOutcome> {
  const handler = Object.prototype.hasOwnProperty.call(toolHandlers, toolName)
    ? toolHandlers[toolName as McpToolName]
    : undefined;
  if (!handler) {
    return { kind: "protocolError", code: McpErrorCode.InvalidParams, message: `Unknown tool: ${toolName}` };
  }
  try {
    return { kind: "result", value: await handler(operations, toolArguments) };
  } catch (error) {
    if (isExpectedToolError(error)) {
      return { kind: "toolError", message: error instanceof Error ? error.message : "Tool execution failed" };
    }
    console.error(`MCP tool ${toolName} failed for ${context.address} from ${context.remoteAddress}:`, error);
    return { kind: "protocolError", code: McpErrorCode.InternalError, message: "Tool execution failed" };
  }
}