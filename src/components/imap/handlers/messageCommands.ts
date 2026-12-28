import { findFolder } from "../../message/utils/folder.js";
import { createStoredMessage, parseRawMessage } from "../../mime/index.js";
import { FlagStoreMode } from "../enums/flagStoreMode.js";
import { ImapCommand } from "../enums/imapCommand.js";
import type { ImapContext } from "../interfaces/imapSession.js";
import {
  applyFlags,
  compileSearch,
  expandAttributes,
  fetchItems,
  flagList,
  parseStoreMode,
  selectedMessages,
  setsSeen,
  tokenizeImap,
  appendDetails,
  type FetchItem,
  type ImapToken
} from "../utils/imapMailbox.js";
import { attributeNeedsBody, searchNeedsMessageBody } from "../utils/imapHelpers.js";
import { requireAccount, requireSelected } from "./connectionCommands.js";

async function handleFetch(context: ImapContext, tag: string, setText: string, attributeToken: ImapToken | undefined, useUniqueIdentifier: boolean): Promise<void> {
  const { input, session, reader } = context;
  if (!requireSelected(context, tag) || !session.account || !session.selected) {
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, session.selected.folder.storageName);
  session.selected.messages = messages;
  const attributes = expandAttributes(attributeToken);
  const chosen = selectedMessages(messages, setText, useUniqueIdentifier);
  const needsBody = attributes.some((attribute) => attributeNeedsBody(attribute));
  for (const item of chosen) {
    let current = item.message;
    if (!session.selected.readOnly && attributes.some((attribute) => setsSeen(attribute)) && !current.seen) {
      current = await input.messageRepository.updateMessage(session.account.address, session.selected.folder.storageName, current.identifier, {
        seen: true
      });
    }
    if (needsBody) {
      const stored = await input.messageRepository.readMessage(session.account.address, session.selected.folder.storageName, current.identifier);
      current = { ...stored, seen: current.seen, answered: current.answered, flagged: current.flagged, deleted: current.deleted, draft: current.draft };
    }
    const items = attributes.flatMap((attribute) => fetchItems(current, attribute));
    if (!items.length) {
      reader.send(`${tag} BAD Unknown fetch attribute\r\n`);
      return;
    }
    if (useUniqueIdentifier && !attributes.some((attribute) => attribute.toUpperCase().startsWith("UID"))) {
      items.unshift({ text: `UID ${current.uniqueIdentifier}` });
    }
    sendFetch(reader, item.sequence, items);
  }
  reader.send(`${tag} OK FETCH completed\r\n`);
}

async function handleSearch(context: ImapContext, tag: string, tokens: ImapToken[], useUniqueIdentifier: boolean): Promise<void> {
  const { input, session, reader } = context;
  if (!requireSelected(context, tag) || !session.account || !session.selected) {
    return;
  }
  const account = session.account;
  const selected = session.selected;
  const listed = await input.messageRepository.listMessages(account.address, selected.folder.storageName);
  const messages = searchNeedsMessageBody(tokens)
    ? await Promise.all(listed.map((message) => input.messageRepository.readMessage(account.address, selected.folder.storageName, message.identifier)))
    : listed;
  const predicate = compileSearch(tokens, messages, useUniqueIdentifier);
  const numbers = messages.flatMap((message, index) => (predicate(message) ? [useUniqueIdentifier ? message.uniqueIdentifier : index + 1] : []));
  reader.send(`* SEARCH${numbers.length ? ` ${numbers.join(" ")}` : ""}\r\n`);
  reader.send(`${tag} OK SEARCH completed\r\n`);
}

async function handleStore(context: ImapContext, tag: string, setText: string, modeToken: string, flagToken: ImapToken | undefined, useUniqueIdentifier: boolean): Promise<void> {
  const { input, session, reader } = context;
  if (!requireSelected(context, tag) || !session.account || !session.selected) {
    return;
  }
  if (session.selected.readOnly) {
    reader.send(`${tag} NO Folder is read only\r\n`);
    return;
  }
  const parsedMode = parseStoreMode(modeToken);
  if (!parsedMode || !Array.isArray(flagToken)) {
    reader.send(`${tag} BAD Invalid store command\r\n`);
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, session.selected.folder.storageName);
  const chosen = selectedMessages(messages, setText, useUniqueIdentifier);
  for (const item of chosen) {
    const changes = applyFlags(item.message, parsedMode.mode, flagToken.map((flag) => String(flag)));
    const updated = await input.messageRepository.updateMessage(session.account.address, session.selected.folder.storageName, item.message.identifier, changes);
    if (!parsedMode.silent) {
      const items: FetchItem[] = [{ text: flagList(updated) }];
      if (useUniqueIdentifier) {
        items.unshift({ text: `UID ${updated.uniqueIdentifier}` });
      }
      sendFetch(reader, item.sequence, items);
    }
  }
  reader.send(`${tag} OK STORE completed\r\n`);
}

async function handleCopyOrMove(context: ImapContext, tag: string, setText: string, destinationName: string, useUniqueIdentifier: boolean, move: boolean): Promise<void> {
  const { input, session, reader } = context;
  if (!requireSelected(context, tag) || !session.account || !session.selected) {
    return;
  }
  if (move && session.selected.readOnly) {
    reader.send(`${tag} NO Folder is read only\r\n`);
    return;
  }
  const folders = await input.messageRepository.listFolders(session.account.address);
  const destination = findFolder(folders, destinationName);
  if (!destination) {
    reader.send(`${tag} NO Unknown folder\r\n`);
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, session.selected.folder.storageName);
  const chosen = selectedMessages(messages, setText, useUniqueIdentifier);
  if (move) {
    for (const item of chosen) {
      await input.messageRepository.moveMessage(session.account.address, session.selected.folder.storageName, destination.storageName, item.message.identifier);
    }
    for (const sequence of chosen.map((item) => item.sequence).sort((left, right) => right - left)) {
      reader.send(`* ${sequence} EXPUNGE\r\n`);
    }
  } else {
    for (const item of chosen) {
      const stored = await input.messageRepository.readMessage(session.account.address, session.selected.folder.storageName, item.message.identifier);
      await input.messageRepository.appendMessage(session.account.address, destination.storageName, stored);
    }
  }
  reader.send(`${tag} OK ${move ? "MOVE" : "COPY"} completed\r\n`);
}

export async function handleAppend(context: ImapContext, line: string, literal: Buffer): Promise<void> {
  const { input, session, reader } = context;
  const withoutSize = line.replace(/\{\d+\+?\}$/, "").trim();
  const tokens = tokenizeImap(withoutSize);
  const tag = String(tokens[0] || "*");
  if (!requireAccount(context, tag) || !session.account) {
    return;
  }
  if (String(tokens[1] || "").toUpperCase() !== ImapCommand.Append) {
    reader.send(`${tag} BAD Literal is not supported here\r\n`);
    return;
  }
  const folders = await input.messageRepository.listFolders(session.account.address);
  const folderName = String(tokens[2] || "");
  const folder = findFolder(folders, folderName);
  if (!folder) {
    reader.send(`${tag} NO Unknown folder\r\n`);
    return;
  }
  const details = appendDetails(tokens);
  const parsed = parseRawMessage(literal);
  const stored = createStoredMessage(parsed, literal, session.account.address);
  if (details.receivedAt) {
    stored.date = details.receivedAt;
  }
  const changes = applyFlags(stored, FlagStoreMode.Add, details.flagNames);
  const record = await input.messageRepository.appendMessage(session.account.address, folder.storageName, { ...stored, ...changes });
  const state = await input.messageRepository.mailboxState(session.account.address);
  reader.send(`${tag} OK [APPENDUID ${state.validity} ${record.uniqueIdentifier}] APPEND completed\r\n`);
}

export async function handleMessageAccessCommands(context: ImapContext, command: string, tag: string): Promise<boolean> {
  const { session, reader } = context;
  if (command === ImapCommand.Close) {
    if (!requireSelected(context, tag) || !session.selected) {
      return true;
    }
    if (!session.selected.readOnly) {
      await removeDeletedMessages(context);
    }
    session.selected = null;
    reader.send(`${tag} OK CLOSE completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Unselect) {
    session.selected = null;
    reader.send(`${tag} OK UNSELECT completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Expunge) {
    if (!requireSelected(context, tag) || !session.selected) {
      return true;
    }
    if (session.selected.readOnly) {
      reader.send(`${tag} NO Folder is read only\r\n`);
      return true;
    }
    await removeDeletedMessages(context);
    reader.send(`${tag} OK EXPUNGE completed\r\n`);
    return true;
  }
  return false;
}

export async function handleMessageOperations(context: ImapContext, command: string, tag: string, tokens: ImapToken[], argumentStart: number, useUniqueIdentifier: boolean): Promise<boolean> {
  if (command === ImapCommand.Fetch) {
    await handleFetch(context, tag, String(tokens[argumentStart] || ""), tokens[argumentStart + 1], useUniqueIdentifier);
    return true;
  }
  if (command === ImapCommand.Search) {
    await handleSearch(context, tag, tokens.slice(argumentStart), useUniqueIdentifier);
    return true;
  }
  if (command === ImapCommand.Store) {
    await handleStore(context, tag, String(tokens[argumentStart] || ""), String(tokens[argumentStart + 1] || ""), tokens[argumentStart + 2], useUniqueIdentifier);
    return true;
  }
  if (command === ImapCommand.Copy || command === ImapCommand.Move) {
    await handleCopyOrMove(context, tag, String(tokens[argumentStart] || ""), String(tokens[argumentStart + 1] || ""), useUniqueIdentifier, command === ImapCommand.Move);
    return true;
  }
  if (command === ImapCommand.Append) {
    context.reader.send(`${tag} BAD APPEND requires a message literal\r\n`);
    return true;
  }
  return false;
}

async function removeDeletedMessages(context: ImapContext): Promise<void> {
  const { input, session, reader } = context;
  if (!session.account || !session.selected) {
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, session.selected.folder.storageName);
  const deleted = messages.map((message, index) => ({ message, sequence: index + 1 })).filter((item) => item.message.deleted);
  await input.messageRepository.removeMessages(session.account.address, session.selected.folder.storageName, deleted.map((item) => item.message.identifier));
  for (const sequence of deleted.map((item) => item.sequence).sort((left, right) => right - left)) {
    reader.send(`* ${sequence} EXPUNGE\r\n`);
  }
}

function sendFetch(reader: ImapContext["reader"], sequence: number, items: FetchItem[]): void {
  reader.send(`* ${sequence} FETCH (`);
  items.forEach((item, itemIndex) => {
    if (itemIndex > 0) {
      reader.send(" ");
    }
    if (item.buffer && item.prefix) {
      reader.send(`${item.prefix} {${item.buffer.length}}\r\n`);
      reader.send(item.buffer);
      return;
    }
    reader.send(item.text || "");
  });
  reader.send(")\r\n");
}

