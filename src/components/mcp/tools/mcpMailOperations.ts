import { HttpError } from "../../httpError/index.js";
import { MailFolderName } from "../../message/enums/mailFolderName.js";
import type { MailboxState, MessageDraft, MessageRecord } from "../../message/interfaces/mailTypes.js";
import type { MessageRepository } from "../../message/interfaces/messageRepository.js";
import type { PublicAccount } from "../../account/interfaces/accountRecord.js";
import type { McpDependencies } from "../interfaces/mcpDependencies.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { assertAddressList, isValidAddress, parseAddressList } from "../../text/index.js";
import { createMessageIdentifier, createRawMessage, createSnippet, parseRawMessage, sanitizeMessageHtml, type OutboundAttachment } from "../../mime/index.js";
import { messageSendError } from "../../web/utils/messageSendError.js";
import { maximumInlineAttachmentBytes, maximumMcpMarkIdentifiers, maximumMcpSearchScanPerFolder } from "../constants/mcpServerConstants.js";
import { optionalBoolean, optionalLimit, optionalString, requireString, requireStringArray } from "./mcpToolArguments.js";

interface McpMessageView {
  identifier: string;
  folder: string;
  from: { name: string; address: string };
  to: string[];
  subject: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  snippet: string;
}

interface McpAttachmentView {
  fileName: string;
  contentType: string;
  size: number;
  contentEncoded: string;
  contentOmitted: boolean;
}

interface McpDraftInput {
  to: string;
  copy: string;
  blindCopy: string;
  subject: string;
  text: string;
  html: string;
  attachments: unknown;
}

// Every operation in this class resolves the mailbox from the authenticated
// account only (this.account.address). No method accepts a mailbox address from
// the caller, which is what makes cross-mailbox access structurally impossible.
export class McpMailOperations {
  constructor(
    private readonly dependencies: McpDependencies,
    private readonly account: PublicAccount,
    private readonly remoteAddress: string
  ) {}

  async listFolders(): Promise<unknown> {
    const folders = await this.dependencies.messageRepository.listFolders(this.account.address);
    const state: MailboxState = await this.dependencies.messageRepository.mailboxState(this.account.address);
    const views = [];
    for (const folder of folders) {
      const { total, unseen } = await this.dependencies.messageRepository.countMessages(this.account.address, folder.storageName);
      views.push({
        name: folder.displayName,
        storageName: folder.storageName,
        permanent: folder.permanent,
        specialUse: folder.specialUse,
        subscribed: state.subscriptions.includes(folder.storageName),
        messageCount: total,
        unseenCount: unseen
      });
    }
    return { folders: views };
  }

  async listMessages(toolArguments: Record<string, unknown>): Promise<unknown> {
    const folder = requireString(toolArguments, "folder");
    const limit = optionalLimit(toolArguments);
    const messages = await this.dependencies.messageRepository.listMessages(this.account.address, folder);
    const newestFirst = [...messages].reverse();
    return { folder, count: Math.min(limit, newestFirst.length), messages: newestFirst.slice(0, limit).map((message) => messageView(message)) };
  }

  async readMessage(toolArguments: Record<string, unknown>): Promise<unknown> {
    const folder = requireString(toolArguments, "folder");
    const identifier = requireString(toolArguments, "identifier");
    const message = await this.dependencies.messageRepository.readMessage(this.account.address, folder, identifier);
    return {
      identifier: message.identifier,
      folder,
      headers: {
        fromName: message.fromName || "",
        fromAddress: message.fromAddress || "",
        toAddresses: message.toAddresses || [],
        copyAddresses: message.copyAddresses || [],
        subject: message.subject || "",
        date: message.date || "",
        messageId: message.messageIdentifierHeader || "",
        inReplyTo: message.inReplyTo || ""
      },
      seen: Boolean(message.seen),
      flagged: Boolean(message.flagged),
      text: message.text || "",
      // MCP-01 fix: received HTML is stored as-received, so sanitize at the output
      // boundary exactly like the web read route (messageRoutes.ts) does. This
      // prevents active content from inbound mail reaching MCP clients.
      html: sanitizeMessageHtml(message.html || ""),
      attachments: (message.attachments || []).map((attachment) => attachmentView(attachment))
    };
  }

  async sendMessage(toolArguments: Record<string, unknown>): Promise<unknown> {
    const input = readDraftInput(toolArguments);
    const toAddresses = parseAddressList(input.to);
    assertAddressList(toAddresses, "To");
    const copyAddresses = parseAddressList(input.copy);
    const blindCopyAddresses = parseAddressList(input.blindCopy);
    for (const address of [...copyAddresses, ...blindCopyAddresses]) {
      if (!isValidAddress(address)) {
        throw new HttpError(400, `${address} is not a valid email address`);
      }
    }
    const organization = await this.dependencies.organizationRepository.read();
    const domain = organization?.domain || this.account.address.split("@")[1];
    const limits = (await this.dependencies.settingsRepository.read()).limits;
    const rawBuffer = createRawMessage({
      fromName: this.account.displayName,
      fromAddress: this.account.address,
      toAddresses,
      copyAddresses,
      subject: input.subject,
      text: input.text,
      html: sanitizeMessageHtml(input.html),
      attachments: parseOutboundAttachments(input.attachments, limits.maximumMessageBytes),
      messageIdentifierHeader: createMessageIdentifier(domain),
      inReplyTo: "",
      date: new Date()
    });
    let result;
    try {
      result = await this.dependencies.deliveryService.deliver({
        fromAddress: this.account.address,
        recipientAddresses: [...toAddresses, ...copyAddresses, ...blindCopyAddresses],
        rawBuffer,
        authenticatedAddress: this.account.address,
        remoteAddress: this.remoteAddress,
        protocol: MailProtocol.Web,
        acceptExternalImmediately: true,
        bounceMissingMailboxes: true
      });
    } catch (error) {
      // MCP-02 fix: map delivery failures through the same friendly-message
      // mapping the web send route uses, so internal delivery detail never
      // reaches the client verbatim.
      const friendly = messageSendError(error);
      if (!friendly) {
        throw error;
      }
      throw new HttpError(friendly.statusCode, friendly.message);
    }
    return { sent: true, from: this.account.address, to: toAddresses, ...result };
  }

  async searchMessages(toolArguments: Record<string, unknown>): Promise<unknown> {
    const query = requireString(toolArguments, "query").toLowerCase();
    const requestedFolder = optionalString(toolArguments, "folder");
    const limit = optionalLimit(toolArguments);
    const folders = requestedFolder
      ? [requestedFolder]
      : (await this.dependencies.messageRepository.listFolders(this.account.address)).map((folder) => folder.storageName);
    // MCP-04 fix: bound the scan. Each folder contributes at most the newest
    // maximumMcpSearchScanPerFolder messages, so request cost cannot be amplified
    // by mailbox size. `partial` reports when the scan (or the match limit)
    // truncated, so callers know the result may be incomplete.
    const matches: McpMessageView[] = [];
    let partial = false;
    for (const folder of folders) {
      const outcome = await scanFolderForSearch(this.dependencies.messageRepository, this.account.address, folder, query, maximumMcpSearchScanPerFolder);
      partial = partial || outcome.partial;
      for (const match of outcome.matches) {
        if (matches.length >= limit) {
          partial = true;
          break;
        }
        matches.push(match);
      }
      if (matches.length >= limit) {
        break;
      }
    }
    return { query, folders: folders.length, partial, messages: matches };
  }

  async createDraft(toolArguments: Record<string, unknown>): Promise<unknown> {
    const input = readDraftInput(toolArguments);
    const organization = await this.dependencies.organizationRepository.read();
    const domain = organization?.domain || this.account.address.split("@")[1];
    const toAddresses = parseAddressList(input.to).filter((address) => isValidAddress(address));
    const copyAddresses = parseAddressList(input.copy).filter((address) => isValidAddress(address));
    const subject = input.subject || "(no subject)";
    const limits = (await this.dependencies.settingsRepository.read()).limits;
    const rawBuffer = createRawMessage({
      fromName: this.account.displayName,
      fromAddress: this.account.address,
      toAddresses: toAddresses.length ? toAddresses : [this.account.address],
      copyAddresses,
      subject,
      text: input.text,
      html: sanitizeMessageHtml(input.html),
      attachments: parseOutboundAttachments(input.attachments, limits.maximumMessageBytes),
      messageIdentifierHeader: createMessageIdentifier(domain),
      inReplyTo: "",
      date: new Date()
    });
    const draft: MessageDraft = {
      fromName: this.account.displayName,
      fromAddress: this.account.address,
      toAddresses,
      copyAddresses,
      subject,
      text: input.text,
      html: sanitizeMessageHtml(input.html),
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
    const record = await this.dependencies.messageRepository.appendMessage(this.account.address, MailFolderName.Drafts, draft);
    return { draft: messageView(record) };
  }

  async listDrafts(toolArguments: Record<string, unknown>): Promise<unknown> {
    const limit = optionalLimit(toolArguments);
    const messages = await this.dependencies.messageRepository.listMessages(this.account.address, MailFolderName.Drafts);
    const newestFirst = [...messages].reverse();
    return { count: Math.min(limit, newestFirst.length), drafts: newestFirst.slice(0, limit).map((message) => messageView(message)) };
  }

  async createFolder(toolArguments: Record<string, unknown>): Promise<unknown> {
    const name = requireString(toolArguments, "name");
    const folder = await this.dependencies.messageRepository.createFolder(this.account.address, name);
    return { folder: { name: folder.displayName, storageName: folder.storageName, permanent: folder.permanent } };
  }

  async deleteFolder(toolArguments: Record<string, unknown>): Promise<unknown> {
    const name = requireString(toolArguments, "name");
    await this.dependencies.messageRepository.deleteFolder(this.account.address, name);
    return { deleted: true, name };
  }

  async markMessages(toolArguments: Record<string, unknown>): Promise<unknown> {
    const folder = requireString(toolArguments, "folder");
    const identifiers = requireStringArray(toolArguments, "identifiers", maximumMcpMarkIdentifiers);
    const seen = optionalBoolean(toolArguments, "seen");
    const flagged = optionalBoolean(toolArguments, "flagged");
    if (seen === undefined && flagged === undefined) {
      throw new HttpError(400, "Provide seen or flagged to change");
    }
    const changes: { seen?: boolean; flagged?: boolean } = {};
    if (seen !== undefined) {
      changes.seen = seen;
    }
    if (flagged !== undefined) {
      changes.flagged = flagged;
    }
    const updated: McpMessageView[] = [];
    const notFound: string[] = [];
    for (const identifier of identifiers) {
      try {
        const message = await this.dependencies.messageRepository.updateMessage(this.account.address, folder, identifier, changes);
        updated.push(messageView(message));
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 404) {
          notFound.push(identifier);
          continue;
        }
        throw error;
      }
    }
    return { updated: updated.length, notFound };
  }
}

function readDraftInput(toolArguments: Record<string, unknown>): McpDraftInput {
  return {
    to: optionalString(toolArguments, "to"),
    copy: optionalString(toolArguments, "copy"),
    blindCopy: optionalString(toolArguments, "bcc"),
    subject: optionalString(toolArguments, "subject"),
    text: optionalString(toolArguments, "text"),
    html: optionalString(toolArguments, "html"),
    attachments: toolArguments.attachments
  };
}

interface McpFolderScanOutcome {
  matches: McpMessageView[];
  partial: boolean;
  scanned: number;
}

// Scans at most `scanLimit` newest messages of one folder (headers and snippets
// first; full-body reads only inside the window). Exported for unit testing the
// bound without seeding a mailbox past the production cap.
export async function scanFolderForSearch(
  repository: Pick<MessageRepository, "listMessages" | "readMessage">,
  address: string,
  folder: string,
  query: string,
  scanLimit: number
): Promise<McpFolderScanOutcome> {
  const needle = query.toLowerCase();
  const messages = await repository.listMessages(address, folder);
  const newestFirst = [...messages].reverse();
  const window = newestFirst.slice(0, scanLimit);
  const matches: McpMessageView[] = [];
  for (const message of window) {
    const header = `${message.fromName} ${message.fromAddress} ${message.subject} ${message.snippet || ""}`.toLowerCase();
    if (header.includes(needle)) {
      matches.push(messageView(message));
      continue;
    }
    const stored = await repository.readMessage(address, folder, message.identifier);
    if (`${stored.text}`.toLowerCase().includes(needle)) {
      matches.push(messageView(stored));
    }
  }
  return { matches, partial: newestFirst.length > scanLimit, scanned: window.length };
}

function messageView(record: MessageRecord): McpMessageView {
  return {
    identifier: record.identifier,
    folder: record.folderName,
    from: { name: record.fromName || "", address: record.fromAddress || "" },
    to: record.toAddresses || [],
    subject: record.subject || "(no subject)",
    date: record.date || "",
    seen: Boolean(record.seen),
    flagged: Boolean(record.flagged),
    snippet: record.snippet || createSnippet(record.text || "")
  };
}

function attachmentView(attachment: { fileName: string; contentType: string; size: number; contentEncoded: string }): McpAttachmentView {
  const size = attachment.size || 0;
  const tooLarge = size > maximumInlineAttachmentBytes;
  return {
    fileName: attachment.fileName,
    contentType: attachment.contentType || "application/octet-stream",
    size,
    contentEncoded: tooLarge ? "" : attachment.contentEncoded || "",
    contentOmitted: tooLarge
  };
}

function parseOutboundAttachments(value: unknown, maximumBytes: number): OutboundAttachment[] {
  if (!Array.isArray(value) || !value.length) {
    return [];
  }
  const attachments: OutboundAttachment[] = [];
  let total = 0;
  for (const item of value) {
    if (!item || typeof item !== "object") {
      throw new HttpError(400, "Attachment is invalid");
    }
    const record = item as Record<string, unknown>;
    const content = Buffer.from(String(record.contentEncoded ?? ""), "base64");
    total += content.length;
    if (total > maximumBytes) {
      throw new HttpError(413, "Attachments are too large");
    }
    const fileName = String(record.fileName ?? "").replace(/[\\/\r\n"]/g, "").slice(0, 120) || "attachment";
    const contentType = String(record.contentType ?? "").split(";")[0].trim() || "application/octet-stream";
    attachments.push({
      fileName,
      contentType,
      content,
      contentIdentifier: String(record.contentIdentifier ?? "").replace(/[<>\r\n]/g, "").slice(0, 120)
    });
  }
  return attachments;
}