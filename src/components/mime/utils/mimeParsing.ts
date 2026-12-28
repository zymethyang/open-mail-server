import type { AttachmentRecord, MessageDraft, ParsedMessage } from "../../message/interfaces/mailTypes.js";
import { isValidAddress, normalizeAddress, splitAddress } from "../../text/index.js";
import type { AddressPiece, HeaderMap, MimePart } from "../interfaces/mimePart.js";
import { cleanHeader } from "./mimeFormatting.js";
import { createMessageIdentifier } from "./mimeBuilding.js";

const MAXIMUM_MIME_DEPTH = 50;

function decodeQuotedPrintable(value: string): Buffer {
  const normalized = value.replace(/=\r\n/g, "").replace(/=\n/g, "");
  const bytes: number[] = [];
  for (let index = 0; index < normalized.length; index += 1) {
    if (normalized[index] === "=" && /^[0-9A-Fa-f]{2}$/.test(normalized.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(normalized.slice(index + 1, index + 3), 16));
      index += 2;
      continue;
    }
    bytes.push(normalized.charCodeAt(index) & 0xff);
  }
  return Buffer.from(bytes);
}

function decodeTransfer(body: Buffer, encoding: string): Buffer {
  const normalized = encoding.toLowerCase();
  if (normalized === "base64") {
    return Buffer.from(body.toString("ascii").replace(/\s+/g, ""), "base64");
  }
  if (normalized === "quoted-printable") {
    return decodeQuotedPrintable(body.toString("latin1"));
  }
  return body;
}

function decodeBytes(bytes: Buffer, charset: string): string {
  const normalized = charset.toLowerCase();
  if (normalized === "iso-8859-1" || normalized === "latin1" || normalized === "windows-1252") {
    return bytes.toString("latin1");
  }
  return bytes.toString("utf8");
}

function decodeEncodedWords(value: string): string {
  return value.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_match, charset: string, encoding: string, text: string) => {
    const bytes = encoding.toUpperCase() === "B" ? Buffer.from(text, "base64") : decodeQuotedPrintable(text.replace(/_/g, " "));
    return decodeBytes(bytes, charset);
  });
}

function parseHeaders(headerText: string): HeaderMap {
  const headers: HeaderMap = {};
  const unfolded = headerText.replace(/\r\n[ \t]+/g, " ").replace(/\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r\n|\n/)) {
    const separator = line.indexOf(":");
    if (separator <= 0) {
      continue;
    }
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = decodeEncodedWords(line.slice(separator + 1).trim());
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  return headers;
}

function headerParameter(value: string, name: string): string {
  const encodedName = new RegExp(`${name}\\*\\s*=\\s*(?:[^']*)'[^']*'([^;]+)`, "i");
  const encodedMatch = encodedName.exec(value);
  if (encodedMatch?.[1]) {
    const encoded = encodedMatch[1].trim().replace(/"/g, "");
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  const pattern = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i");
  const match = pattern.exec(`;${value}`);
  return (match?.[1] || match?.[2] || "").trim();
}

function mediaType(value: string): string {
  return (value.split(";")[0] || "").trim().toLowerCase();
}

function parseAddressHeader(value: string): AddressPiece[] {
  const pieces: AddressPiece[] = [];
  let current = "";
  let quote = false;
  for (const character of value) {
    if (character === '"') {
      quote = !quote;
    }
    if (character === "," && !quote) {
      pieces.push(...parseAddressGroup(current));
      current = "";
      continue;
    }
    current += character;
  }
  pieces.push(...parseAddressGroup(current));
  return pieces.filter((piece) => isValidAddress(piece.address));
}

function displayName(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').trim();
  }
  return trimmed;
}

function parseAddressGroup(value: string): AddressPiece[] {
  const trimmed = value.trim();
  if (!trimmed) {
    return [];
  }
  const wrapped = /^(.*)<([^<>]+)>$/.exec(trimmed);
  if (wrapped) {
    return [{ name: displayName(wrapped[1]), address: normalizeAddress(wrapped[2]) }];
  }
  return [{ name: "", address: normalizeAddress(trimmed) }];
}

function stripHtml(value: string): string {
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function splitBuffer(buffer: Buffer, marker: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  while (start <= buffer.length) {
    const index = buffer.indexOf(marker, start);
    if (index === -1) {
      parts.push(buffer.subarray(start));
      break;
    }
    parts.push(buffer.subarray(start, index));
    start = index + marker.length;
  }
  return parts;
}

function stripLeadingBreak(buffer: Buffer): Buffer {
  if (buffer[0] === 0x0d && buffer[1] === 0x0a) {
    return buffer.subarray(2);
  }
  if (buffer[0] === 0x0a) {
    return buffer.subarray(1);
  }
  return buffer;
}

export function parseMime(raw: Buffer, depth = 0): MimePart {
  if (depth > MAXIMUM_MIME_DEPTH) {
    throw new Error("MIME nesting too deep");
  }

  const crlf = raw.indexOf("\r\n\r\n");
  const lf = raw.indexOf("\n\n");
  const headerEnd = crlf === -1 ? lf : lf === -1 ? crlf : Math.min(crlf, lf);
  const separatorLength = headerEnd === crlf && crlf !== -1 ? 4 : 2;
  const headerText = (headerEnd === -1 ? raw : raw.subarray(0, headerEnd)).toString("utf8");
  const body = headerEnd === -1 ? Buffer.alloc(0) : raw.subarray(headerEnd + separatorLength);
  const headers = parseHeaders(headerText);
  const contentType = headers["content-type"] || "text/plain";
  const type = mediaType(contentType);
  if (type.startsWith("multipart/")) {
    const boundary = headerParameter(contentType, "boundary");
    const children: MimePart[] = [];
    if (boundary) {
      const sections = splitBuffer(body, Buffer.from(`--${boundary}`)).slice(1);
      for (const section of sections) {
        const content = stripLeadingBreak(section);
        const ending = content.subarray(0, 2).toString("ascii");
        if (ending.startsWith("--")) {
          break;
        }
        children.push(parseMime(content, depth + 1));
      }
    }
    return { headers, body: Buffer.alloc(0), children };
  }
  const encoding = headers["content-transfer-encoding"] || "8bit";
  return { headers, body: decodeTransfer(body, encoding), children: [] };
}

function collectParts(part: MimePart, textParts: string[], htmlParts: string[], attachments: AttachmentRecord[], depth = 0): void {
  if (depth > MAXIMUM_MIME_DEPTH) {
    throw new Error("MIME nesting too deep");
  }

  if (part.children.length) {
    for (const child of part.children) {
      collectParts(child, textParts, htmlParts, attachments, depth + 1);
    }
    return;
  }
  const contentType = part.headers["content-type"] || "text/plain";
  const type = mediaType(contentType);
  const disposition = (part.headers["content-disposition"] || "").toLowerCase();
  const charset = headerParameter(contentType, "charset") || "utf-8";
  const fileName =
    headerParameter(part.headers["content-disposition"] || "", "filename") ||
    headerParameter(contentType, "name");
  if ((type === "text/plain" || type === "text/html") && !disposition.startsWith("attachment") && !fileName) {
    const text = decodeBytes(part.body, charset);
    if (type === "text/html") {
      htmlParts.push(text);
    } else {
      textParts.push(text);
    }
    return;
  }
  if (!part.body.length && !fileName) {
    return;
  }
  const contentIdentifier = (part.headers["content-id"] || "").replace(/^<|>$/g, "").trim();
  attachments.push({
    fileName: cleanHeader(fileName) || `attachment-${attachments.length + 1}`,
    contentType: type || "application/octet-stream",
    size: part.body.length,
    contentEncoded: part.body.toString("base64"),
    contentIdentifier
  });
}

function mailboxAddressesInHeader(value: string | undefined): string[] | null {
  if (!value) {
    return null;
  }
  const pattern = /[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*[a-z0-9-]+/gi;
  return [...value.matchAll(pattern)].map((match) => normalizeAddress(match[0])).filter((address) => isValidAddress(address));
}

export function senderMailboxAddresses(rawBuffer: Buffer): { from: string[] | null; sender: string[] | null } {
  const headers = parseMime(rawBuffer).headers;
  return {
    from: mailboxAddressesInHeader(headers.from),
    sender: mailboxAddressesInHeader(headers.sender)
  };
}

export function parseRawMessage(rawBuffer: Buffer): ParsedMessage {
  const part = parseMime(rawBuffer);
  const textParts: string[] = [];
  const htmlParts: string[] = [];
  const attachments: AttachmentRecord[] = [];
  collectParts(part, textParts, htmlParts, attachments);
  const from = parseAddressHeader(part.headers.from || "")[0];
  const dateValue = part.headers.date ? new Date(part.headers.date) : new Date();
  return {
    fromName: from?.name || "",
    fromAddress: from?.address || "",
    toAddresses: parseAddressHeader(part.headers.to || "").map((item) => item.address),
    copyAddresses: parseAddressHeader(part.headers.cc || "").map((item) => item.address),
    blindCopyAddresses: parseAddressHeader(part.headers.bcc || "").map((item) => item.address),
    subject: part.headers.subject || "",
    text: textParts.join("\n").trim() || stripHtml(htmlParts.join(" ")),
    html: htmlParts.join("\n"),
    date: Number.isNaN(dateValue.getTime()) ? new Date().toISOString() : dateValue.toISOString(),
    messageIdentifierHeader: part.headers["message-id"] || "",
    inReplyTo: part.headers["in-reply-to"] || "",
    attachments
  };
}

export function createStoredMessage(parsed: ParsedMessage, rawBuffer: Buffer, envelopeFromAddress: string): MessageDraft {
  const fromAddress = parsed.fromAddress || normalizeAddress(envelopeFromAddress);
  return {
    fromName: parsed.fromName || "",
    fromAddress,
    toAddresses: parsed.toAddresses,
    copyAddresses: parsed.copyAddresses,
    subject: parsed.subject || "(no subject)",
    text: parsed.text || "",
    html: parsed.html || "",
    date: parsed.date,
    messageIdentifierHeader: parsed.messageIdentifierHeader || createMessageIdentifier(splitAddress(fromAddress).host),
    inReplyTo: parsed.inReplyTo || "",
    seen: false,
    answered: false,
    flagged: false,
    deleted: false,
    draft: false,
    keywords: [],
    rawEncoded: rawBuffer.toString("base64"),
    rawSize: rawBuffer.length,
    attachments: parsed.attachments
  };
}