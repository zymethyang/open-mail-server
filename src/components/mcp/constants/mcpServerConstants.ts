import { maximumConfigurableMessageBytes } from "../../configuration/constants/serverDefaults.js";

// Implementation decision: open-mail-server ships a minimal hand-rolled MCP server
// instead of the official @modelcontextprotocol/sdk. The project keeps zero runtime
// dependencies (only typescript and @types/node as devDeps), the required protocol
// surface is small and stateless (initialize, notifications/initialized, ping,
// tools/list, tools/call over JSON-RPC 2.0 / HTTP), and a hand-rolled endpoint keeps
// mailbox credential authentication and per-request isolation fully under our control.
// The Streamable HTTP transport is implemented per the 2025-03-26 specification:
// POST /mcp carries JSON-RPC messages, single JSON-RPC requests are answered with
// application/json (a spec-permitted alternative to text/event-stream), notifications
// are answered with 202 Accepted, and GET/DELETE return 405 because the server is
// stateless and assigns no Mcp-Session-Id.

export const mcpEndpointPath = "/mcp";

export const mcpServerName = "open-mail-server";

export const mcpServerVersion = "1.4.0";

export const supportedMcpProtocolVersions = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

export const latestMcpProtocolVersion = "2025-03-26";

export const mcpAuthenticationRealm = "open-mail-server";

export const maximumMcpRequestBytes = maximumConfigurableMessageBytes * 2;

export const maximumMcpListLimit = 200;

export const defaultMcpListLimit = 50;

export const maximumMcpMarkIdentifiers = 100;

// MCP-04: search_messages scans at most this many newest messages per folder, so
// one request cannot be amplified into unbounded mailbox I/O. Truncated scans are
// reported to the caller via the `partial` flag.
export const maximumMcpSearchScanPerFolder = 500;

export const maximumInlineAttachmentBytes = 256 * 1024;

// Tool arguments that could attempt to address a mailbox other than the one
// resolved from the authenticated identity. Any of these keys carrying a value
// that normalizes to a different address is rejected with HTTP 403.
export const foreignMailboxArgumentKeys = ["address", "mailbox", "mailboxAddress", "ownerAddress"] as const;