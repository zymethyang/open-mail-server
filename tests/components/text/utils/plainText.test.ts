import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanDisplayName, oneLine } from "../../../../src/components/text/utils/plainText.js";

describe("plain text logic", () => {
  it("collapses line breaks and limits the length", () => {
    assert.equal(oneLine("  hello\r\nworld\n", 8), "hello wo");
    assert.equal(oneLine(null), "");
    assert.equal(oneLine(undefined, 5), "");
  });

  it("keeps a display name on one line and within 80 characters", () => {
    assert.equal(cleanDisplayName(" Ada\nNguyen "), "Ada Nguyen");
    assert.equal(cleanDisplayName("x".repeat(100)).length, 80);
    assert.equal(cleanDisplayName(null), "");
  });

  it("handles unicode text correctly", () => {
    assert.equal(oneLine("你好世界"), "你好世界");
    assert.equal(oneLine("café résumé"), "café résumé");
    assert.equal(oneLine("🎉 emoji test 🚀"), "🎉 emoji test 🚀");
    assert.equal(cleanDisplayName("日本語テスト"), "日本語テスト");
  });

  it("handles very long text truncation", () => {
    const longText = "a".repeat(1000);
    assert.equal(oneLine(longText).length, 400);
    assert.equal(oneLine(longText, 500).length, 500);
    assert.equal(cleanDisplayName(longText).length, 80);
    assert.equal(oneLine(longText, 100).length, 100);
  });

  it("handles empty text", () => {
    assert.equal(oneLine(""), "");
    assert.equal(oneLine("   "), "");
    assert.equal(cleanDisplayName(""), "");
    assert.equal(cleanDisplayName("   "), "");
  });

  it("handles text with only whitespace", () => {
    assert.equal(oneLine("   \t\n  "), "");
    assert.equal(oneLine("\n\n\n"), "");
    assert.equal(cleanDisplayName("  \t\t  "), "");
  });

  it("handles text with special characters", () => {
    assert.equal(oneLine("hello<>world"), "hello<>world");
    assert.equal(oneLine("test&quote\"single'"), "test&quote\"single'");
    assert.equal(oneLine("path\\to\\file"), "path\\to\\file");
    assert.equal(cleanDisplayName("name@example.com"), "name@example.com");
  });

  it("handles mixed line break types", () => {
    assert.equal(oneLine("line1\r\nline2\nline3\rline4"), "line1 line2 line3 line4");
    assert.equal(oneLine("  spaced\r\n  lines  "), "spaced   lines");
  });

  it("handles null and undefined values", () => {
    assert.equal(oneLine(null), "");
    assert.equal(oneLine(undefined), "");
    assert.equal(cleanDisplayName(null), "");
    assert.equal(cleanDisplayName(undefined), "");
  });

  it("handles numeric and other types", () => {
    assert.equal(oneLine(12345), "12345");
    assert.equal(oneLine(0), "0");
    assert.equal(oneLine(false), "false");
    assert.equal(cleanDisplayName(99999), "99999");
  });
});