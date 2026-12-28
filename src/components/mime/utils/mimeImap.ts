import type { MessageDraft } from "../../message/interfaces/mailTypes.js";
import { splitAddress } from "../../text/index.js";
import { formatRfc5322Date } from "./mimeFormatting.js";

export function quoteImap(value: unknown): string {
  const text = String(value ?? "");
  if (text === "") {
    return '""';
  }
  if (/^[\x20-\x7E]*$/.test(text) && !/["\\]/.test(text)) {
    return `"${text}"`;
  }
  if (/^[\x20-\x7E]*$/.test(text)) {
    return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return `{${Buffer.byteLength(text, "utf8")}}\r\n${text}`;
}

export function imapAddressGroup(addresses: string[], namesByAddress = new Map<string, string>()): string {
  if (!addresses.length) {
    return "NIL";
  }
  const items = addresses.map((address) => {
    const parts = splitAddress(address);
    const name = namesByAddress.get(address) || "";
    const personal = name ? quoteImap(name) : "NIL";
    return `(${personal} NIL ${quoteImap(parts.mailbox)} ${quoteImap(parts.host)})`;
  });
  return `(${items.join("")})`;
}

export function buildEnvelope(message: MessageDraft): string {
  const names = new Map<string, string>();
  if (message.fromAddress) {
    names.set(message.fromAddress, message.fromName || "");
  }
  const date = message.date ? quoteImap(formatRfc5322Date(new Date(message.date))) : "NIL";
  const subject = message.subject ? quoteImap(message.subject) : '""';
  const from = imapAddressGroup(message.fromAddress ? [message.fromAddress] : [], names);
  const to = imapAddressGroup(message.toAddresses);
  const copy = imapAddressGroup(message.copyAddresses);
  const reply = message.inReplyTo ? quoteImap(message.inReplyTo) : "NIL";
  const identifier = message.messageIdentifierHeader ? quoteImap(message.messageIdentifierHeader) : "NIL";
  return `ENVELOPE (${date} ${subject} ${from} ${from} ${from} ${to} ${copy} NIL ${reply} ${identifier})`;
}