import { ImapCommand } from "../enums/imapCommand.js";
import type { ImapToken } from "./imapMailbox.js";

export function capabilityText(secure: boolean): string {
  const parts = ["IMAP4rev1", "LITERAL+", "IDLE", "MOVE", "NAMESPACE", "UNSELECT", "SPECIAL-USE", "ID"];
  if (secure) {
    parts.push("AUTH=PLAIN", "LOGIN");
  } else {
    parts.push("LOGINDISABLED", ImapCommand.StartTls);
  }
  return parts.join(" ");
}

export function attributeNeedsBody(attribute: string): boolean {
  const upper = attribute.replace(/<\d+(?:\.\d+)?>$/, "").toUpperCase();
  return upper !== "UID" && upper !== "FLAGS" && upper !== "INTERNALDATE" && upper !== "RFC822.SIZE" && upper !== "ENVELOPE";
}

export function searchNeedsMessageBody(tokens: ImapToken[]): boolean {
  for (const token of tokens) {
    if (Array.isArray(token)) {
      if (searchNeedsMessageBody(token)) {
        return true;
      }
      continue;
    }
    const word = String(token).toUpperCase();
    if (word === "BODY" || word === "TEXT") {
      return true;
    }
  }
  return false;
}