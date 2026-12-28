import { HttpError } from "../../httpError/index.js";
import { authenticatorImage, createOneTimePasswordSecret, oneTimePasswordUri } from "../../oneTimePassword/index.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import {
  writeSessionCookie,
  connectionIsSecure,
  sendJson,
  textValue,
  requireAccount,
  requireCsrfToken,
  requestIsMutating
} from "./shared.js";

export async function handleAccountPassword(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.AccountPassword) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const current = await dependencies.accountRepository.verifyCredentials(account.address, textValue(context.body.currentPassword));
  if (!current) {
    throw new HttpError(401, "Current password is wrong");
  }
  const updated = await dependencies.accountRepository.replacePassword(account.address, textValue(context.body.password));
  await dependencies.sessionRepository.removeForAddress(updated.address);
  const { identifier, csrfToken } = await dependencies.sessionRepository.create(updated.address, updated.role);
  writeSessionCookie(response, identifier, connectionIsSecure(request));
  sendJson(response, 200, { account: updated, csrfToken });
  return true;
}

export async function handleAccountOtpStart(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.AccountOneTimePassword) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const secret = createOneTimePasswordSecret();
  await dependencies.accountRepository.storePendingOneTimePassword(account.address, secret);
  const uri = oneTimePasswordUri({
    issuer: "Open Mail Server",
    accountName: account.address,
    secret
  });
  sendJson(response, 200, { secret, image: authenticatorImage(uri) });
  return true;
}

export async function handleAccountOtpConfirm(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.AccountOneTimePasswordConfirm) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const updated = await dependencies.accountRepository.confirmOneTimePassword(account.address, textValue(context.body.code));
  if (!updated) {
    throw new HttpError(401, "That authenticator code is wrong");
  }
  sendJson(response, 200, { account: updated });
  return true;
}

export async function handleAccountOtpRemove(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.AccountOneTimePasswordRemove) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const current = await dependencies.accountRepository.verifyCredentials(account.address, textValue(context.body.password));
  const matches = await dependencies.accountRepository.oneTimePasswordMatches(account.address, textValue(context.body.code));
  if (!current || !matches) {
    throw new HttpError(401, "Password or authenticator code is wrong");
  }
  const updated = await dependencies.accountRepository.clearOneTimePassword(account.address);
  sendJson(response, 200, { account: updated });
  return true;
}

export async function handleMailClientSettings(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies,
  mailClientSettingsFn: (deps: WebServerDependencies, company: OrganizationRecord) => Promise<unknown>
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.MailClientSettings) {
    return false;
  }
  requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!organization) {
    throw new HttpError(404, "This server is not set up");
  }
  sendJson(response, 200, { clients: await mailClientSettingsFn(dependencies, organization) });
  return true;
}

export async function handleMailboxEvents(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.MailboxEvents) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const stopListening = dependencies.mailboxEvents.subscribe((change) => {
    if (change.address !== account.address || response.writableEnded || response.destroyed) {
      return;
    }
    response.write(`data: ${JSON.stringify({ folderName: change.folderStorageName })}\n\n`);
  });
  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
  response.write(": connected\n\n");
  const heartbeat = setInterval(() => {
    if (response.writableEnded || response.destroyed) {
      clearInterval(heartbeat);
      return;
    }
    response.write(":\n\n");
  }, 20000);
  heartbeat.unref();
  request.on("close", () => {
    clearInterval(heartbeat);
    stopListening();
  });
  return true;
}