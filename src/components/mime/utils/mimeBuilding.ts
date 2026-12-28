import { randomBytes } from "node:crypto";
import type { OutboundAttachment } from "../interfaces/outboundAttachment.js";
import { encodeHeaderValue, formatAddressHeader, formatRfc5322Date, cleanHeader } from "./mimeFormatting.js";
import { normalizeBody, wrapBase64 } from "./mimeBodyUtils.js";

export function sanitizeMessageHtml(value: string): string {
  const withoutActiveContent = value
    .replace(/<\s*(script|iframe|object|embed|base|meta|link|form|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|iframe|object|embed|base|meta|link|form|svg|math)\b[^>]*\/?\s*>/gi, "");
  return withoutActiveContent
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(\s(?:href|src)\s*=\s*)(["'])([\s\S]*?)\2/gi, (_match, prefix: string, quote: string, location: string) => {
      return safeMessageLocation(location) ? `${prefix}${quote}${location.trim()}${quote}` : `${prefix}${quote}${quote}`;
    })
    .replace(/javascript:|vbscript:|data:text\/html/gi, "");
}

function safeMessageLocation(location: string): boolean {
  const target = location.trim();
  if (/^(https?:|mailto:)/i.test(target) || /^data:image\/(png|jpeg|jpg|gif|webp)(;|,)/i.test(target)) {
    return true;
  }
  if (!/^cid:/i.test(target) || /javascript:|vbscript:|data:/i.test(target)) {
    return false;
  }
  return /^cid:[^\s"'<>]+$/i.test(target);
}

function buildMessageHeaders(input: {
  fromName: string;
  fromAddress: string;
  toAddresses: string[];
  copyAddresses: string[];
  subject: string;
  messageIdentifierHeader: string;
  inReplyTo: string;
  date: Date;
}): string[] {
  const headers = [
    `From: ${formatAddressHeader(input.fromName, input.fromAddress)}`,
    `To: ${input.toAddresses.map((address) => formatAddressHeader("", address)).join(", ")}`
  ];
  if (input.copyAddresses.length) {
    headers.push(`Cc: ${input.copyAddresses.map((address) => formatAddressHeader("", address)).join(", ")}`);
  }
  headers.push(`Date: ${formatRfc5322Date(input.date)}`, `Subject: ${encodeHeaderValue(input.subject)}`, `Message-ID: ${input.messageIdentifierHeader}`);
  if (input.inReplyTo) {
    headers.push(`In-Reply-To: ${cleanHeader(input.inReplyTo)}`);
  }
  headers.push("MIME-Version: 1.0");
  return headers;
}

function buildAttachmentParts(attachments: OutboundAttachment[]): Buffer[] {
  return attachments.map((attachment) => {
    const disposition = attachment.contentIdentifier ? "inline" : "attachment";
    const identifier = attachment.contentIdentifier ? [`Content-ID: <${cleanHeader(attachment.contentIdentifier)}>`] : [];
    const fileName = cleanHeader(attachment.fileName).replace(/"/g, "") || "attachment";
    return entityPart(
      [
        `Content-Type: ${cleanHeader(attachment.contentType) || "application/octet-stream"}; name="${fileName}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: ${disposition}; filename="${fileName}"`,
        ...identifier
      ],
      Buffer.from(wrapBase64(attachment.content), "utf8")
    );
  });
}

export function createRawMessage(input: {
  fromName: string;
  fromAddress: string;
  toAddresses: string[];
  copyAddresses: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: OutboundAttachment[];
  messageIdentifierHeader: string;
  inReplyTo: string;
  date: Date;
}): Buffer {
  const headers = buildMessageHeaders(input);
  const text = normalizeBody(input.text);
  const html = sanitizeMessageHtml(input.html || "");
  const attachments = input.attachments || [];
  const textBody = entityPart(["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit"], Buffer.from(text, "utf8"));

  if (!html && !attachments.length) {
    return joinParts([Buffer.from(`${headers.join("\r\n")}\r\n`, "utf8"), textBody]);
  }

  const alternativeParts = [textBody];
  if (html) {
    alternativeParts.push(
      entityPart(["Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: 8bit"], Buffer.from(normalizeBody(html), "utf8"))
    );
  }

  const alternativeBoundary = randomBytes(12).toString("hex");
  const alternative = alternativeParts.length === 1
    ? textBody
    : joinParts([
        Buffer.from(`Content-Type: multipart/alternative; boundary="${alternativeBoundary}"\r\n\r\n`, "utf8"),
        multipartBody(alternativeBoundary, alternativeParts)
      ]);

  if (!attachments.length) {
    return joinParts([Buffer.from(`${headers.join("\r\n")}\r\n`, "utf8"), alternative]);
  }

  const mixedBoundary = randomBytes(12).toString("hex");
  const attachmentParts = buildAttachmentParts(attachments);

  return joinParts([
    Buffer.from(`${headers.join("\r\n")}\r\nContent-Type: multipart/mixed; boundary="${mixedBoundary}"\r\n\r\n`, "utf8"),
    multipartBody(mixedBoundary, [alternative, ...attachmentParts])
  ]);
}

export function createMessageIdentifier(domain: string): string {
  return `<${randomBytes(12).toString("hex")}@${domain || "localhost"}>`;
}

export function entityPart(headers: string[], body: Buffer): Buffer {
  return joinParts([Buffer.from(`${headers.join("\r\n")}\r\n\r\n`, "utf8"), body, Buffer.from("\r\n", "utf8")]);
}

export function multipartBody(boundary: string, parts: Buffer[]): Buffer {
  const chunks = parts.flatMap((part) => [Buffer.from(`--${boundary}\r\n`, "utf8"), part]);
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return Buffer.concat(chunks);
}

export function joinParts(parts: Buffer[]): Buffer {
  return Buffer.concat(parts);
}