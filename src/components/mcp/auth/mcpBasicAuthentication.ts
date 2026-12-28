import type http from "node:http";
import { HttpError } from "../../httpError/index.js";
import { normalizeAddress } from "../../text/index.js";
import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import type { PublicAccount } from "../../account/interfaces/accountRecord.js";
import type { McpDependencies } from "../interfaces/mcpDependencies.js";

interface McpBasicCredentials {
  address: string;
  password: string;
}

// The password is never logged, echoed, or persisted by this module; it exists only
// long enough to be checked against AccountRepository.verifyCredentials.
export function parseBasicAuthorizationHeader(header: string): McpBasicCredentials | null {
  const match = /^basic[ \t]+(\S.*)$/i.exec(header.trim());
  if (!match) {
    return null;
  }
  let decoded: string;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return null;
  }
  const separator = decoded.indexOf(":");
  if (separator <= 0) {
    return null;
  }
  const address = decoded.slice(0, separator).trim();
  if (!address) {
    return null;
  }
  return { address, password: decoded.slice(separator + 1) };
}

export async function authenticateMcpRequest(request: http.IncomingMessage, dependencies: McpDependencies): Promise<PublicAccount> {
  const header = request.headers.authorization;
  const supplied = Array.isArray(header) ? header[0] : header || "";
  const credentials = supplied ? parseBasicAuthorizationHeader(supplied) : null;
  if (!credentials) {
    throw new HttpError(401, "Authentication required");
  }
  const address = normalizeAddress(credentials.address);
  const guardKey = `mcp:${address}`;
  const blocked = dependencies.signInGuard.rejectionMessage(guardKey);
  if (blocked) {
    throw new HttpError(429, blocked);
  }
  const account = await dependencies.accountRepository.verifyCredentials(address, credentials.password);
  if (!account) {
    dependencies.signInGuard.recordFailure(guardKey);
    // MCP-03: audit trail for rejected MCP credentials, mirroring the web
    // sign-in record. The password is never written to the activity log.
    await dependencies.activityLogger.record({
      protocol: MailProtocol.Web,
      action: ActivityAction.SignIn,
      remoteAddress: request.socket.remoteAddress || "",
      mailboxAddress: address,
      senderAddress: "",
      recipientAddresses: [],
      subject: "",
      byteCount: 0,
      result: ActivityResult.Rejected,
      detail: "invalid credentials"
    });
    throw new HttpError(401, "Invalid credentials");
  }
  dependencies.signInGuard.recordSuccess(guardKey);
  return account;
}