import type { MessageRecord } from "../../message/interfaces/mailTypes.js";
import { buildEnvelope, filterHeaderFields, formatInternalDate, quoteImap, rawBufferFromMessage, splitHeaderAndBody } from "../../mime/index.js";
import type { FetchItem } from "../interfaces/fetchItem.js";
import { flagList } from "./imapFlags.js";
import type { ImapToken } from "./imapTokenizer.js";

function sectionBytes(message: MessageRecord, rawBuffer: Buffer, section: string): Buffer {
  const parts = splitHeaderAndBody(rawBuffer);
  if (!section) {
    return rawBuffer;
  }
  const upper = section.toUpperCase().trim();
  if (upper === "HEADER") {
    return Buffer.concat([parts.header, Buffer.from("\r\n\r\n")]);
  }
  if (upper === "TEXT") {
    return parts.body;
  }
  const fieldMatch = /^HEADER\.FIELDS(?:\.NOT)?\s*\((.*)\)\s*$/i.exec(section.trim());
  if (fieldMatch) {
    const names = fieldMatch[1].split(/\s+/).filter(Boolean);
    return filterHeaderFields(parts.header, names, !/^HEADER\.FIELDS\.NOT/i.test(section));
  }
  if (upper === "1" || upper === "1.TEXT" || upper === "1.TEXT") {
    return Buffer.from(message.text || "", "utf8");
  }
  if (upper === "1.MIME") {
    return Buffer.from("Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n", "utf8");
  }
  const attachmentNumber = Number(upper);
  if (Number.isInteger(attachmentNumber) && attachmentNumber >= 2) {
    const attachment = (message.attachments || [])[attachmentNumber - 2];
    if (attachment) {
      return Buffer.from(attachment.contentEncoded || "", "base64");
    }
  }
  return Buffer.alloc(0);
}

function bodyStructure(message: MessageRecord): string {
  const text = message.text || "";
  const size = Buffer.byteLength(text, "utf8");
  const lines = text ? text.split(/\r\n|\n|\r/).length : 0;
  const plain = `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${size} ${lines} NIL NIL NIL)`;
  if (!message.attachments?.length) {
    return plain;
  }
  const parts = [plain];
  for (const attachment of message.attachments) {
    parts.push(
      `("APPLICATION" "OCTET-STREAM" NIL NIL NIL "BASE64" ${attachment.size || 0} NIL ("ATTACHMENT" ("FILENAME" ${quoteImap(attachment.fileName || "attachment")})) NIL)`
    );
  }
  return `(${parts.join("")} "MIXED" NIL NIL NIL)`;
}

export function fetchItems(message: MessageRecord, attribute: string): FetchItem[] {
  const partialMatch = /<(\d+)(?:\.(\d+))?>$/.exec(attribute);
  const cleanAttribute = attribute.replace(/<\d+(?:\.\d+)?>$/, "");
  const rawBuffer = rawBufferFromMessage(message);
  const upper = cleanAttribute.toUpperCase();
  let items: FetchItem[] = [];
  if (upper === "UID") {
    items = [{ text: `UID ${message.uniqueIdentifier}` }];
  } else if (upper === "FLAGS") {
    items = [{ text: flagList(message) }];
  } else if (upper === "INTERNALDATE") {
    items = [{ text: `INTERNALDATE "${formatInternalDate(message.date)}"` }];
  } else if (upper === "RFC822.SIZE") {
    items = [{ text: `RFC822.SIZE ${message.rawSize || rawBuffer.length}` }];
  } else if (upper === "ENVELOPE") {
    items = [{ text: buildEnvelope(message) }];
  } else if (upper === "BODY" || upper === "BODYSTRUCTURE") {
    items = [{ text: `${upper === "BODY" ? "BODY" : "BODYSTRUCTURE"} ${bodyStructure(message)}` }];
  } else if (upper === "RFC822") {
    items = [{ prefix: "RFC822", buffer: rawBuffer }];
  } else if (upper === "RFC822.HEADER") {
    items = [{ prefix: "RFC822.HEADER", buffer: sectionBytes(message, rawBuffer, "HEADER") }];
  } else if (upper === "RFC822.TEXT") {
    items = [{ prefix: "RFC822.TEXT", buffer: sectionBytes(message, rawBuffer, "TEXT") }];
  } else {
    const bodyMatch = /^BODY(?:\.PEEK)?\[([\s\S]*)\]$/i.exec(cleanAttribute);
    if (bodyMatch) {
      items = [{ prefix: `BODY[${bodyMatch[1]}]`, buffer: sectionBytes(message, rawBuffer, bodyMatch[1]) }];
    }
  }
  if (partialMatch) {
    const start = Number(partialMatch[1]);
    const count = partialMatch[2] ? Number(partialMatch[2]) : undefined;
    return items.map((item) => {
      if (!item.buffer) {
        return item;
      }
      const slice = item.buffer.subarray(start, count === undefined ? undefined : start + count);
      return { ...item, prefix: `${item.prefix}<${start}>`, buffer: slice };
    });
  }
  return items;
}

export function setsSeen(attribute: string): boolean {
  const upper = attribute.toUpperCase();
  if (upper.includes(".PEEK")) {
    return false;
  }
  if (upper === "RFC822" || upper === "RFC822.TEXT" || upper.startsWith("BODY[")) {
    return !upper.includes("HEADER");
  }
  return false;
}

export function expandAttributes(token: ImapToken | undefined): string[] {
  if (Array.isArray(token)) {
    return token.flatMap((item) => expandAttributes(item));
  }
  const word = String(token || "FLAGS").toUpperCase();
  if (word === "ALL") {
    return ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE"];
  }
  if (word === "FAST") {
    return ["FLAGS", "INTERNALDATE", "RFC822.SIZE"];
  }
  if (word === "FULL") {
    return ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODY"];
  }
  return [String(token || "FLAGS")];
}

export function listRequest(tokens: ImapToken[]): { pattern: string; specialUseOnly: boolean } {
  let index = 2;
  let specialUseOnly = false;
  const selection = tokens[index];
  if (Array.isArray(selection)) {
    specialUseOnly = selection.some((item) => String(item).toUpperCase() === "SPECIAL-USE");
    index += 1;
  }
  const reference = String(tokens[index] ?? "");
  const mailbox = String(tokens[index + 1] ?? "");
  const pattern = reference ? `${reference}${mailbox || "*"}` : mailbox || "*";
  return { pattern, specialUseOnly };
}

export function matchesPattern(name: string, pattern: string): boolean {
  if (!pattern || pattern === "*" || pattern === "%" || pattern === '""') {
    return true;
  }
  const expression = `^${pattern
    .replace(/[.+?^${}()|[\]\\*]/g, "\\$&")
    .replace(/\\\*/g, ".*")
    .replace(/%/g, "[^/]*")}$`;
  return new RegExp(expression, "i").test(name);
}