import { AccountRole } from "../../account/enums/accountRole.js";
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
  sendJson,
  textValue,
  requireAdministrator,
  requireAccount,
  requireCsrfToken,
  requestIsMutating
} from "./shared.js";

export async function handleMailboxList(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Mailboxes) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  sendJson(response, 200, { mailboxes: await dependencies.accountRepository.listAccounts() });
  return true;
}

export async function handleMailboxCreate(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Mailboxes) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!organization) {
    throw new HttpError(409, "Set up the company domain first");
  }
  const account = await dependencies.accountRepository.createAccount({
    address: textValue(context.body.address),
    displayName: textValue(context.body.displayName),
    password: textValue(context.body.password),
    role: AccountRole.Member,
    domain: organization.domain
  });
  await dependencies.messageRepository.ensureMailbox(account.address);
  sendJson(response, 201, { account });
  return true;
}

export async function handleMailboxPassword(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.MailboxPassword) {
    return false;
  }
  const administrator = requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const updated = await dependencies.accountRepository.replacePassword(
    normalizeAddress(context.body.address),
    textValue(context.body.password)
  );
  await dependencies.sessionRepository.removeForAddress(updated.address);
  await dependencies.activityLogger.record({
    protocol: MailProtocol.Web,
    action: ActivityAction.Account,
    remoteAddress: request.socket.remoteAddress || "",
    mailboxAddress: updated.address,
    senderAddress: administrator.address,
    recipientAddresses: [],
    subject: "",
    byteCount: 0,
    result: ActivityResult.Accepted,
    detail: "password replaced"
  });
  sendJson(response, 200, { account: updated });
  return true;
}

export async function handleMailboxAccess(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.MailboxAccess) {
    return false;
  }
  const administrator = requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const address = normalizeAddress(context.body.address);
  const disabled = context.body.disabled === true;
  if (disabled && address === administrator.address) {
    throw new HttpError(400, "Another administrator must disable this mailbox");
  }
  const updated = await dependencies.accountRepository.setDisabled(address, disabled);
  if (updated.disabled) {
    await dependencies.sessionRepository.removeForAddress(updated.address);
  }
  await dependencies.activityLogger.record({
    protocol: MailProtocol.Web,
    action: ActivityAction.Account,
    remoteAddress: request.socket.remoteAddress || "",
    mailboxAddress: updated.address,
    senderAddress: administrator.address,
    recipientAddresses: [],
    subject: "",
    byteCount: 0,
    result: ActivityResult.Accepted,
    detail: updated.disabled ? "mailbox disabled" : "mailbox enabled"
  });
  sendJson(response, 200, { account: updated });
  return true;
}

export async function handleFolderList(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Folders) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const folders = await dependencies.messageRepository.listFolders(account.address);
  const counts = [];
  for (const folder of folders) {
    const { total, unseen } = await dependencies.messageRepository.countMessages(account.address, folder.storageName);
    counts.push({
      ...folder,
      messageCount: total,
      unseenCount: unseen
    });
  }
  sendJson(response, 200, { folders: counts });
  return true;
}