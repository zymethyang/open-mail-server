import type { MessageRecord } from "../../message/interfaces/mailTypes.js";
import type { ImapToken } from "./imapTokenizer.js";
import { selectedMessages } from "./imapSelection.js";

function parseImapDate(value: string): number | null {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value);
  if (!match) {
    return null;
  }
  const monthIndex = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(match[2].toLowerCase());
  if (monthIndex < 0) {
    return null;
  }
  return Date.UTC(Number(match[3]), monthIndex, Number(match[1]));
}

function dayNumber(isoDate: string): number {
  const date = new Date(isoDate);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function fieldText(message: MessageRecord, word: string): string {
  if (word === "FROM") {
    return `${message.fromName || ""} ${message.fromAddress || ""}`;
  }
  if (word === "TO") {
    return (message.toAddresses || []).join(" ");
  }
  if (word === "CC") {
    return (message.copyAddresses || []).join(" ");
  }
  if (word === "SUBJECT") {
    return message.subject || "";
  }
  if (word === "BODY") {
    return message.text || "";
  }
  return `${message.fromName || ""} ${message.fromAddress || ""} ${(message.toAddresses || []).join(" ")} ${message.subject || ""} ${message.text || ""}`;
}

function parseFlagSearch(word: string): ((message: MessageRecord) => boolean) | null {
  if (word === "UNSEEN" || word === "NEW") {
    return (message) => !message.seen;
  }
  if (word === "SEEN") {
    return (message) => message.seen;
  }
  if (word === "DELETED" || word === "UNDELETED") {
    return (message) => (word === "DELETED" ? message.deleted : !message.deleted);
  }
  if (word === "DRAFT" || word === "UNDRAFT") {
    return (message) => (word === "DRAFT" ? message.draft : !message.draft);
  }
  if (word === "FLAGGED" || word === "UNFLAGGED") {
    return (message) => (word === "FLAGGED" ? message.flagged : !message.flagged);
  }
  if (word === "ANSWERED" || word === "UNANSWERED") {
    return (message) => (word === "ANSWERED" ? message.answered : !message.answered);
  }
  if (word === "RECENT") {
    return () => false;
  }
  if (word === "OLD") {
    return () => true;
  }
  return null;
}

function parseTextSearch(word: string, working: ImapToken[], index: number): { matcher: (message: MessageRecord) => boolean; nextIndex: number } | null {
  if (["FROM", "TO", "CC", "SUBJECT", "TEXT", "BODY"].includes(word)) {
    const value = String(working[index] ?? "");
    return {
      matcher: (message) => fieldText(message, word).toLowerCase().includes(value.toLowerCase()),
      nextIndex: index + 1
    };
  }
  if (word === "HEADER") {
    const name = String(working[index] ?? "");
    const value = String(working[index + 1] ?? "");
    return {
      matcher: (message) => fieldText(message, name.toUpperCase()).toLowerCase().includes(value.toLowerCase()),
      nextIndex: index + 2
    };
  }
  return null;
}

function parseDateSearch(word: string, working: ImapToken[], index: number): { matcher: (message: MessageRecord) => boolean; nextIndex: number } | null {
  if (word === "SINCE" || word === "BEFORE" || word === "ON" || word === "SENTSINCE" || word === "SENTBEFORE" || word === "SENTON") {
    const boundary = parseImapDate(String(working[index] ?? ""));
    return {
      matcher: (message) => {
        if (boundary === null) {
          return false;
        }
        const day = dayNumber(message.date);
        if (word.endsWith("SINCE")) {
          return day >= boundary;
        }
        if (word.endsWith("BEFORE")) {
          return day < boundary;
        }
        return day === boundary;
      },
      nextIndex: index + 1
    };
  }
  return null;
}

function parseKey(
  index: number,
  working: ImapToken[],
  messages: MessageRecord[],
  useUniqueIdentifier: boolean
): { matcher: (message: MessageRecord) => boolean; nextIndex: number } {
  if (index >= working.length) {
    return { matcher: () => true, nextIndex: index };
  }
  const token = working[index];
  let nextIndex = index + 1;

  if (Array.isArray(token)) {
    const result = compileSearch(token, messages, useUniqueIdentifier);
    return { matcher: result, nextIndex };
  }

  const word = String(token).toUpperCase();

  if (word === "NOT") {
    const inner = parseKey(nextIndex, working, messages, useUniqueIdentifier);
    return { matcher: (message) => !inner.matcher(message), nextIndex: inner.nextIndex };
  }
  if (word === "OR") {
    const left = parseKey(nextIndex, working, messages, useUniqueIdentifier);
    const right = parseKey(left.nextIndex, working, messages, useUniqueIdentifier);
    return { matcher: (message) => left.matcher(message) || right.matcher(message), nextIndex: right.nextIndex };
  }
  if (word === "ALL") {
    return { matcher: () => true, nextIndex };
  }

  const flagSearch = parseFlagSearch(word);
  if (flagSearch) {
    return { matcher: flagSearch, nextIndex };
  }

  const textSearch = parseTextSearch(word, working, nextIndex);
  if (textSearch) {
    return { matcher: textSearch.matcher, nextIndex: textSearch.nextIndex };
  }

  if (word === "UID") {
    const setText = String(working[nextIndex] ?? "");
    const matched = new Set(selectedMessages(messages, setText, true).map((item) => item.message.identifier));
    return { matcher: (message) => matched.has(message.identifier), nextIndex: nextIndex + 1 };
  }

  if (word === "LARGER" || word === "SMALLER") {
    const size = Number(working[nextIndex] ?? 0);
    return {
      matcher: (message) => (word === "LARGER" ? (message.rawSize || 0) > size : (message.rawSize || 0) < size),
      nextIndex: nextIndex + 1
    };
  }

  const dateSearch = parseDateSearch(word, working, nextIndex);
  if (dateSearch) {
    return { matcher: dateSearch.matcher, nextIndex: dateSearch.nextIndex };
  }

  if (word === "RETURN") {
    if (Array.isArray(working[nextIndex])) {
      nextIndex += 1;
    }
    return { matcher: () => true, nextIndex };
  }

  if (word === "KEYWORD" || word === "UNKEYWORD") {
    const keyword = String(working[nextIndex] ?? "");
    return {
      matcher: (message) => {
        const present = (message.keywords || []).some((item) => item.toLowerCase() === keyword.toLowerCase());
        return word === "KEYWORD" ? present : !present;
      },
      nextIndex: nextIndex + 1
    };
  }

  if (/^(\d+|\*)$/.test(word) || word.includes(":")) {
    const matched = new Set(selectedMessages(messages, word, useUniqueIdentifier).map((item) => item.message.identifier));
    return { matcher: (message) => matched.has(message.identifier), nextIndex };
  }

  throw Object.assign(new Error(`Unsupported search key ${word}`), { imapStatus: "NO" });
}

export function compileSearch(tokens: ImapToken[], messages: MessageRecord[], useUniqueIdentifier: boolean): (message: MessageRecord) => boolean {
  let index = 0;
  const working = [...tokens];
  if (String(working[0] || "").toUpperCase() === "CHARSET") {
    working.splice(0, 2);
  }

  const parts: Array<(message: MessageRecord) => boolean> = [];
  while (index < working.length) {
    const result = parseKey(index, working, messages, useUniqueIdentifier);
    parts.push(result.matcher);
    index = result.nextIndex;
  }
  return (message) => parts.every((part) => part(message));
}