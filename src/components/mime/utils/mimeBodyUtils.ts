export function normalizeBody(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
}

export function wrapBase64(content: Buffer): string {
  const encoded = content.toString("base64");
  const lines: string[] = [];
  for (let index = 0; index < encoded.length; index += 76) {
    lines.push(encoded.slice(index, index + 76));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function createSnippet(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 140);
}

export function rawBufferFromMessage(message: { rawEncoded?: string }): Buffer {
  return Buffer.from(message.rawEncoded || "", "base64");
}

export function splitHeaderAndBody(rawBuffer: Buffer): { header: Buffer; body: Buffer } {
  const marker = Buffer.from("\r\n\r\n");
  const index = rawBuffer.indexOf(marker);
  if (index === -1) {
    return { header: rawBuffer, body: Buffer.alloc(0) };
  }
  return {
    header: rawBuffer.subarray(0, index),
    body: rawBuffer.subarray(index + marker.length)
  };
}

export function filterHeaderFields(headerBuffer: Buffer, fieldNames: string[], includeMatches: boolean): Buffer {
  const lines = headerBuffer.toString("utf8").split(/\r\n|\n/);
  const wanted = new Set(fieldNames.map((name) => name.toLowerCase()));
  const kept: string[] = [];
  let keepCurrent = false;
  for (const line of lines) {
    if (!line) {
      continue;
    }
    if (line.startsWith(" ") || line.startsWith("\t")) {
      if (keepCurrent) {
        kept.push(line);
      }
      continue;
    }
    const name = line.split(":")[0].toLowerCase();
    keepCurrent = includeMatches ? wanted.has(name) : !wanted.has(name);
    if (keepCurrent) {
      kept.push(line);
    }
  }
  return Buffer.from(kept.length ? `${kept.join("\r\n")}\r\n\r\n` : "\r\n", "utf8");
}