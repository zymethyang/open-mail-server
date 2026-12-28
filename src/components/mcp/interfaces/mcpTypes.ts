export interface McpJsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface McpJsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: McpJsonRpcErrorObject;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallParams {
  name?: unknown;
  arguments?: unknown;
}

export interface McpToolExecutionOutcome {
  kind: "result" | "toolError" | "protocolError";
  value?: unknown;
  message?: string;
  code?: number;
}