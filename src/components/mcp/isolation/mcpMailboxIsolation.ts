import { HttpError } from "../../httpError/index.js";
import { normalizeAddress } from "../../text/index.js";
import { foreignMailboxArgumentKeys } from "../constants/mcpServerConstants.js";

// Isolation contract: every mailbox operation resolves the mailbox from the
// authenticated identity only. No tool schema accepts a mailbox address, and any
// tool call that nevertheless carries a foreign-mailbox targeting argument is a
// rejected isolation attempt (HTTP 403), not a silent ignore.
//
// MCP-08 clarification: this guard is defense-in-depth only. The structural
// isolation boundary is that no tool reads any mailbox identity from its
// arguments — every repository call uses the address resolved from verified
// credentials. A future tool author must not mistake this top-level,
// string-only guard for the boundary itself: nested values are not inspected,
// and adding a tool that consumes a mailbox address from arguments would
// re-open the bypass this guard is not designed to stop.
export function assertNoForeignMailboxTarget(toolArguments: Record<string, unknown>, authenticatedAddress: string): void {
  const authenticated = normalizeAddress(authenticatedAddress);
  for (const key of foreignMailboxArgumentKeys) {
    const value = toolArguments[key];
    if (typeof value !== "string") {
      continue;
    }
    if (normalizeAddress(value) !== authenticated) {
      throw new HttpError(403, "Mailbox operations are limited to the authenticated mailbox");
    }
  }
}