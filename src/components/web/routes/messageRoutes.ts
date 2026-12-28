import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { MailFolderName } from "../../message/enums/mailFolderName.js";
import { HttpError } from "../../httpError/index.js";
import { isValidAddress, parseAddressList, assertAddressList } from "../../text/index.js";
import { createMessageIdentifier, createRawMessage, parseRawMessage, sanitizeMessageHtml } from "../../mime/index.js";
import { messageSendError } from "../utils/messageSendError.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint, matchApiEndpoint } from "../enums/apiEndpoint.js";
import {
  sendJson,
  textValue,
  readOutboundAttachments,
  summary,
  requireAccount,
  requireCsrfToken,
  requestIsMutating,
  attachmentDownloadHeaders
} from "./shared.js";

export async function handleSendMessage(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Messages) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  try {
    const toAddresses = parseAddressList(context.body.to);
    const copyAddresses = parseAddressList(context.body.copy);
    const blindCopyAddresses = parseAddressList(context.body.blindCopy);
    assertAddressList(toAddresses, "To");
    for (const address of [...copyAddresses, ...blindCopyAddresses]) {
      if (!isValidAddress(address)) {
        throw new HttpError(400, `Invalid address: ${address}`);
      }
    }
    const domain = organization?.domain || account.address.split("@")[1];
    const rawBuffer = createRawMessage({
      fromName: account.displayName,
      fromAddress: account.address,
      toAddresses,
      copyAddresses,
      subject: textValue(context.body.subject),
      text: textValue(context.body.text),
      html: sanitizeMessageHtml(textValue(context.body.html)),
      attachments: readOutboundAttachments(context.body.attachments, (await dependencies.settingsRepository.read()).limits.maximumMessageBytes),
      messageIdentifierHeader: createMessageIdentifier(domain),
      inReplyTo: textValue(context.body.inReplyTo),
      date: new Date()
    });
    const result = await dependencies.deliveryService.deliver({
      fromAddress: account.address,
      recipientAddresses: [...toAddresses, ...copyAddresses, ...blindCopyAddresses],
      rawBuffer,
      authenticatedAddress: account.address,
      remoteAddress: request.socket.remoteAddress || "",
      protocol: MailProtocol.Web,
      acceptExternalImmediately: true,
      bounceMissingMailboxes: true
    });
    sendJson(response, 201, result);
  } catch (error) {
    const friendly = messageSendError(error);
    if (!friendly) {
      throw error;
    }
    throw new HttpError(friendly.statusCode, friendly.message);
  }
  return true;
}

export async function handleCreateDraft(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Drafts) {
    return false;
  }
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const domain = organization?.domain || account.address.split("@")[1];
  const toAddresses = parseAddressList(context.body.to).filter((address) => isValidAddress(address));
  const copyAddresses = parseAddressList(context.body.copy).filter((address) => isValidAddress(address));
  const rawBuffer = createRawMessage({
    fromName: account.displayName,
    fromAddress: account.address,
    toAddresses: toAddresses.length ? toAddresses : [account.address],
    copyAddresses,
    subject: textValue(context.body.subject) || "(no subject)",
    text: textValue(context.body.text),
    html: sanitizeMessageHtml(textValue(context.body.html)),
    attachments: readOutboundAttachments(context.body.attachments, (await dependencies.settingsRepository.read()).limits.maximumMessageBytes),
    messageIdentifierHeader: createMessageIdentifier(domain),
    inReplyTo: "",
    date: new Date()
  });
  const parsedDraft = {
    fromName: account.displayName,
    fromAddress: account.address,
    toAddresses,
    copyAddresses,
    subject: textValue(context.body.subject) || "(no subject)",
    text: textValue(context.body.text),
    html: sanitizeMessageHtml(textValue(context.body.html)),
    date: new Date().toISOString(),
    messageIdentifierHeader: createMessageIdentifier(domain),
    inReplyTo: "",
    seen: true,
    answered: false,
    flagged: false,
    deleted: false,
    draft: true,
    rawEncoded: rawBuffer.toString("base64"),
    rawSize: rawBuffer.length,
    attachments: parseRawMessage(rawBuffer).attachments
  };
  const record = await dependencies.messageRepository.appendMessage(account.address, MailFolderName.Drafts, parsedDraft);
  sendJson(response, 201, { message: summary(record) });
  return true;
}

interface FolderMatch {
  folder: string;
  message: string;
  attachment?: string;
}

export function matchFolderRoute(pathName: string): FolderMatch | null {
  const folderAttachment = matchApiEndpoint(pathName, ApiEndpoint.FolderAttachment);
  const folderMessage = matchApiEndpoint(pathName, ApiEndpoint.FolderMessage);
  const folderMessages = matchApiEndpoint(pathName, ApiEndpoint.FolderMessages);
  if (folderAttachment) {
    return { folder: folderAttachment.folder, message: folderAttachment.message, attachment: folderAttachment.attachment };
  }
  if (folderMessage) {
    return { folder: folderMessage.folder, message: folderMessage.message };
  }
  if (folderMessages) {
    return { folder: folderMessages.folder, message: "" };
  }
  return null;
}

export async function handleFolderMessages(
  context: ServerRequest,
  folderMatch: FolderMatch,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response, url } = context;
  const { folder, message: identifier, attachment: attachmentIndex } = folderMatch;
  const account = requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }

  if (request.method === "GET" && !identifier) {
    const search = (url.searchParams.get("search") || "").trim().toLowerCase();
    const messages = await dependencies.messageRepository.listMessages(account.address, folder);
    const visible = [];
    for (const message of [...messages].reverse()) {
      const header = `${message.fromName} ${message.fromAddress} ${message.subject} ${message.snippet || ""}`.toLowerCase();
      if (!search || header.includes(search)) {
        visible.push(summary(message));
        continue;
      }
      const stored = await dependencies.messageRepository.readMessage(account.address, folder, message.identifier);
      if (`${stored.text}`.toLowerCase().includes(search)) {
        visible.push(summary(stored));
      }
    }
    sendJson(response, 200, { messages: visible });
    return true;
  }

  if (request.method === "GET" && identifier && attachmentIndex !== undefined) {
    const message = await dependencies.messageRepository.readMessage(account.address, folder, identifier);
    const attachment = message.attachments[Number(attachmentIndex)];
    if (!attachment) {
      throw new HttpError(404, "Attachment not found");
    }
    const content = Buffer.from(attachment.contentEncoded || "", "base64");
    response.writeHead(200, attachmentDownloadHeaders(attachment.fileName, attachment.contentType || "", content.length));
    response.end(content);
    return true;
  }

  if (request.method === "GET" && identifier) {
    const message = await dependencies.messageRepository.readMessage(account.address, folder, identifier);
    if (!message.seen) {
      await dependencies.messageRepository.updateMessage(account.address, folder, identifier, { seen: true });
      message.seen = true;
    }
    sendJson(response, 200, {
      message: {
        ...summary(message),
        text: message.text || "",
        html: sanitizeMessageHtml(message.html || ""),
        messageIdentifierHeader: message.messageIdentifierHeader || "",
        attachments: (message.attachments || []).map((attachment, index) => ({
          index,
          fileName: attachment.fileName,
          contentType: attachment.contentType,
          size: attachment.size || 0,
          contentIdentifier: attachment.contentIdentifier || ""
        }))
      }
    });
    return true;
  }

  if (request.method === "PATCH" && identifier) {
    const changes: { seen?: boolean; flagged?: boolean } = {};
    if (typeof context.body.seen === "boolean") {
      changes.seen = context.body.seen;
    }
    if (typeof context.body.flagged === "boolean") {
      changes.flagged = context.body.flagged;
    }
    const message = await dependencies.messageRepository.updateMessage(account.address, folder, identifier, changes);
    sendJson(response, 200, { message: summary(message) });
    return true;
  }

  if (request.method === "DELETE" && identifier) {
    if (folder.toLowerCase() === MailFolderName.Trash) {
      await dependencies.messageRepository.removeMessages(account.address, folder, [identifier]);
    } else {
      await dependencies.messageRepository.moveMessage(account.address, folder, MailFolderName.Trash, identifier);
    }
    sendJson(response, 200, { removed: true });
    return true;
  }

  return false;
}