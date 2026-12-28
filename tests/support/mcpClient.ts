export interface McpCredentials {
  address: string;
  password: string;
}

export interface McpRawResponse {
  status: number;
  text: string;
  payload: Record<string, unknown>;
  headers: Headers;
}

export interface McpToolCallView {
  status: number;
  isError: boolean;
  data: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  error: { code: number; message: string } | null;
}

export function basicAuthorizationHeader(credentials: McpCredentials): string {
  const encoded = Buffer.from(`${credentials.address}:${credentials.password}`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}

export async function mcpPost(
  baseUrl: string,
  credentials: McpCredentials | null,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<McpRawResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...extraHeaders };
  if (credentials) {
    headers.Authorization = basicAuthorizationHeader(credentials);
  }
  const response = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body)
  });
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return { status: response.status, text, payload, headers: response.headers };
}

export async function mcpRequestWithoutBody(baseUrl: string, method: string, credentials: McpCredentials | null): Promise<McpRawResponse> {
  const headers: Record<string, string> = {};
  if (credentials) {
    headers.Authorization = basicAuthorizationHeader(credentials);
  }
  const response = await fetch(`${baseUrl}/mcp`, { method, headers });
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return { status: response.status, text, payload, headers: response.headers };
}

export function jsonRpcRequest(method: string, params?: unknown, id: string | number | null = 1): Record<string, unknown> {
  const message: Record<string, unknown> = { jsonrpc: "2.0", method };
  if (id !== null) {
    message.id = id;
  }
  if (params !== undefined) {
    message.params = params;
  }
  return message;
}

export function jsonRpcNotification(method: string): Record<string, unknown> {
  return { jsonrpc: "2.0", method };
}

export async function mcpToolCall(
  baseUrl: string,
  credentials: McpCredentials,
  name: string,
  toolArguments: Record<string, unknown>
): Promise<McpToolCallView> {
  const response = await mcpPost(baseUrl, credentials, jsonRpcRequest("tools/call", { name, arguments: toolArguments }));
  return readToolCallView(response);
}

export function readToolCallView(response: McpRawResponse): McpToolCallView {
  const payload = response.payload;
  const result = isRecord(payload.result) ? (payload.result as Record<string, unknown>) : null;
  const error = isRecord(payload.error) ? (payload.error as Record<string, unknown>) : null;
  const content = Array.isArray(result?.content) ? (result!.content as Array<Record<string, unknown>>) : [];
  const text = typeof content[0]?.text === "string" ? String(content[0].text) : "";
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  return {
    status: response.status,
    isError: Boolean(result?.isError),
    data,
    payload,
    error: error ? { code: Number(error.code), message: String(error.message ?? "") } : null
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}