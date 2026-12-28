import { quoteImap } from "../../mime/index.js";
import { findFolder } from "../../message/utils/folder.js";
import { ImapCommand } from "../enums/imapCommand.js";
import type { ImapContext } from "../interfaces/imapSession.js";
import { listRequest, matchesPattern, type ImapToken } from "../utils/imapMailbox.js";
import { announceCount } from "./connectionCommands.js";

export async function handleFolderListingCommands(context: ImapContext, command: string, tag: string, tokens: ImapToken[]): Promise<boolean> {
  const { input, session, reader } = context;
  if (command === ImapCommand.List || command === ImapCommand.ListSubscribed) {
    const request = listRequest(tokens);
    const folders = await input.messageRepository.listFolders(session.account!.address);
    const state = await input.messageRepository.mailboxState(session.account!.address);
    for (const folder of folders) {
      const subscribed = state.subscriptions.includes(folder.storageName);
      if (command === ImapCommand.ListSubscribed && !subscribed) {
        continue;
      }
      if (request.specialUseOnly && !folder.specialUse) {
        continue;
      }
      if (!matchesPattern(folder.displayName, request.pattern)) {
        continue;
      }
      const attributes = ["\\HasNoChildren"];
      if (folder.specialUse) {
        attributes.push(folder.specialUse);
      }
      reader.send(`* ${command} (${attributes.join(" ")}) "/" ${quoteImap(folder.displayName)}\r\n`);
    }
    reader.send(`${tag} OK ${command} completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Status) {
    const folders = await input.messageRepository.listFolders(session.account!.address);
    const folder = findFolder(folders, String(tokens[2] || ""));
    const requested = Array.isArray(tokens[3]) ? tokens[3].map((item) => String(item).toUpperCase()) : [];
    if (!folder) {
      reader.send(`${tag} NO Unknown folder\r\n`);
      return true;
    }
    const messages = await input.messageRepository.listMessages(session.account!.address, folder.storageName);
    const state = await input.messageRepository.mailboxState(session.account!.address);
    const values: string[] = [];
    for (const item of requested) {
      if (item === "MESSAGES") values.push(`MESSAGES ${messages.length}`);
      if (item === "UNSEEN") values.push(`UNSEEN ${messages.filter((message) => !message.seen).length}`);
      if (item === "RECENT") values.push("RECENT 0");
      if (item === "UIDNEXT") values.push(`UIDNEXT ${state.nextUniqueIdentifier}`);
      if (item === "UIDVALIDITY") values.push(`UIDVALIDITY ${state.validity}`);
    }
    reader.send(`* STATUS ${quoteImap(folder.displayName)} (${values.join(" ")})\r\n`);
    reader.send(`${tag} OK STATUS completed\r\n`);
    return true;
  }
  return false;
}

export async function handleFolderManagementCommands(context: ImapContext, command: string, tag: string, tokens: ImapToken[], argumentStart: number): Promise<boolean> {
  const { input, session, reader } = context;
  if (command === ImapCommand.Select || command === ImapCommand.Examine) {
    await selectFolder(context, tag, String(tokens[argumentStart] || tokens[2] || ""), command === ImapCommand.Examine);
    return true;
  }
  if (command === ImapCommand.Create) {
    await input.messageRepository.createFolder(session.account!.address, String(tokens[2] || ""));
    reader.send(`${tag} OK CREATE completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Delete) {
    await input.messageRepository.deleteFolder(session.account!.address, String(tokens[2] || ""));
    reader.send(`${tag} OK DELETE completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Rename) {
    await input.messageRepository.renameFolder(session.account!.address, String(tokens[2] || ""), String(tokens[3] || ""));
    reader.send(`${tag} OK RENAME completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Subscribe || command === ImapCommand.Unsubscribe) {
    await input.messageRepository.setSubscription(session.account!.address, String(tokens[2] || ""), command === ImapCommand.Subscribe);
    reader.send(`${tag} OK ${command} completed\r\n`);
    return true;
  }
  return false;
}

async function selectFolder(context: ImapContext, tag: string, folderName: string, readOnly: boolean): Promise<void> {
  const { input, session, reader } = context;
  if (!session.account) {
    return;
  }
  const folders = await input.messageRepository.listFolders(session.account.address);
  const folder = findFolder(folders, folderName);
  if (!folder) {
    reader.send(`${tag} NO Unknown folder\r\n`);
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, folder.storageName);
  const state = await input.messageRepository.mailboxState(session.account.address);
  session.selected = { folder, readOnly, messages };
  const unseenIndex = messages.findIndex((message) => !message.seen);
  reader.send(`* ${messages.length} EXISTS\r\n`);
  reader.send("* 0 RECENT\r\n");
  reader.send("* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n");
  reader.send("* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Flags permitted\r\n");
  if (unseenIndex >= 0) {
    reader.send(`* OK [UNSEEN ${unseenIndex + 1}] First unseen\r\n`);
  }
  reader.send(`* OK [UIDVALIDITY ${state.validity}] Validity\r\n`);
  reader.send(`* OK [UIDNEXT ${state.nextUniqueIdentifier}] Next identifier\r\n`);
  reader.send(`${tag} OK [${readOnly ? "READ-ONLY" : "READ-WRITE"}] ${readOnly ? "EXAMINE" : "SELECT"} completed\r\n`);
}

export async function handleIdleCommand(context: ImapContext, tag: string): Promise<boolean> {
  const { input, session, reader } = context;
  if (!context.session.account) {
    reader.send(`${tag} NO Select a folder first\r\n`);
    return true;
  }
  if (!session.selected) {
    reader.send(`${tag} NO Select a folder first\r\n`);
    return true;
  }
  session.idle = true;
  session.idleTag = tag;
  session.stopIdleNotifications = input.mailboxEvents.subscribe((change) => {
    try {
      if (!session.idle || !session.account || !session.selected) {
        return;
      }
      if (change.address === session.account.address && change.folderStorageName === session.selected.folder.storageName) {
        announceCount(context).catch((error) => {
          console.error("IMAP IDLE announceCount failed:", error);
        });
      }
    } catch (error) {
      console.error("IMAP IDLE listener error:", error);
    }
  });
  reader.send("+ idling\r\n");
  return true;
}