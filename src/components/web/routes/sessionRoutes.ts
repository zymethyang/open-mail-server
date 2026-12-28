import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { HttpError } from "../../httpError/index.js";
import { normalizeAddress } from "../../text/index.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import {
  writeSessionCookie,
  readCookies,
  readSessionIdentifier,
  connectionIsSecure,
  writePendingSignIn,
  readPendingSignIn,
  clearPendingSignIn,
  sendJson,
  textValue
} from "./shared.js";

export async function handleSignIn(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Session) {
    return false;
  }
  const address = normalizeAddress(context.body.address);
  const key = `sign-in:${address}`;
  const blocked = dependencies.signInGuard.rejectionMessage(key);
  if (blocked) {
    throw new HttpError(429, blocked);
  }
  const account = await dependencies.accountRepository.verifyCredentials(address, textValue(context.body.password));
  if (!account) {
    dependencies.signInGuard.recordFailure(key);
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
  dependencies.signInGuard.recordSuccess(key);
  if (account.oneTimePasswordEnabled) {
    writePendingSignIn(response, account.address, connectionIsSecure(request));
    sendJson(response, 200, { oneTimePasswordRequired: true });
    return true;
  }
  const { identifier, csrfToken } = await dependencies.sessionRepository.create(account.address, account.role);
  writeSessionCookie(response, identifier, connectionIsSecure(request));
  sendJson(response, 200, { account, organization, csrfToken });
  return true;
}

export async function handleOtpVerification(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.SessionOneTimePassword) {
    return false;
  }
  const address = readPendingSignIn(request);
  if (!address) {
    throw new HttpError(401, "Sign in again");
  }
  const key = `sign-in:${address}`;
  const blocked = dependencies.signInGuard.rejectionMessage(key);
  if (blocked) {
    throw new HttpError(429, blocked);
  }
  const matches = await dependencies.accountRepository.oneTimePasswordMatches(address, textValue(context.body.code));
  if (!matches) {
    dependencies.signInGuard.recordFailure(key);
    throw new HttpError(401, "That authenticator code is wrong");
  }
  dependencies.signInGuard.recordSuccess(key);
  clearPendingSignIn(request);
  const account = await dependencies.accountRepository.findAccount(address);
  if (!account) {
    throw new HttpError(401, "Sign in again");
  }
  const { identifier, csrfToken } = await dependencies.sessionRepository.create(account.address, account.role);
  writeSessionCookie(response, identifier, connectionIsSecure(request));
  sendJson(response, 200, { account, organization, csrfToken });
  return true;
}

export async function handleSignOut(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "DELETE" || context.url.pathname !== ApiEndpoint.Session) {
    return false;
  }
  const cookies = readCookies(request);
  await dependencies.sessionRepository.remove(readSessionIdentifier(cookies));
  writeSessionCookie(response, "", connectionIsSecure(request));
  sendJson(response, 200, { signedOut: true });
  return true;
}