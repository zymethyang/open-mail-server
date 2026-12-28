import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMime, parseRawMessage } from "../../../src/components/mime/utils/mimeParsing.js";

function buildNestedMime(depth: number): Buffer {
  if (depth === 0) {
    return Buffer.from([
      "Content-Type: text/plain",
      "",
      "leaf content",
      ""
    ].join("\r\n"), "utf8");
  }

  const boundary = `boundary${depth}`;
  const child = buildNestedMime(depth - 1);
  const lines = [
    `Content-Type: multipart/mixed; boundary=${boundary}`,
    "",
    `--${boundary}`,
    child.toString("utf8").replace(/\r\n$/, ""),
    `--${boundary}--`,
    ""
  ];
  return Buffer.from(lines.join("\r\n"), "utf8");
}

describe("MIME depth limit", () => {
  it("parses messages with normal nesting depth", () => {
    const raw = buildNestedMime(10);
    const part = parseMime(raw);
    assert.ok(part.children.length > 0);
  });

  it("throws a controlled error when nesting exceeds the limit", () => {
    const raw = buildNestedMime(60);
    assert.throws(
      () => parseMime(raw),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "MIME nesting too deep");
        return true;
      }
    );
  });

  it("throws through parseRawMessage for deeply nested messages", () => {
    const raw = buildNestedMime(60);
    assert.throws(
      () => parseRawMessage(raw),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "MIME nesting too deep");
        return true;
      }
    );
  });

  it("parses messages at the boundary of the limit", () => {
    const raw = buildNestedMime(49);
    const part = parseMime(raw);
    assert.ok(part.children.length > 0);
  });

  it("handles a simple non-multipart message", () => {
    const raw = Buffer.from([
      "Content-Type: text/plain",
      "",
      "simple content",
      ""
    ].join("\r\n"), "utf8");
    const part = parseMime(raw);
    assert.equal(part.children.length, 0);
  });
});