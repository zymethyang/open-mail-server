import { test, describe } from "node:test";
import assert from "node:assert";
import { sanitizeMessageHtml } from "../../../src/components/mime/utils/mimeMessage.js";

describe("HTML sanitizer security tests", () => {
  test("strips script tags", () => {
    const input = "<p>Hello</p><script>alert('XSS')</script>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<script"), "Script tag should be removed");
    assert(!output.includes("alert"), "Script content should be removed");
  });

  test("strips iframe tags", () => {
    const input = "<p>Hello</p><iframe src='http://evil.com'></iframe>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<iframe"), "Iframe tag should be removed");
    assert(!output.includes("evil.com"), "Iframe content should be removed");
  });

  test("strips object tags", () => {
    const input = "<object data='http://evil.com'></object>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<object"), "Object tag should be removed");
  });

  test("strips embed tags", () => {
    const input = "<embed src='http://evil.com'>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<embed"), "Embed tag should be removed");
  });

  test("strips form tags", () => {
    const input = "<form action='http://evil.com'><input type='submit'></form>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<form"), "Form tag should be removed");
    assert(!output.includes("<input"), "Input tag should be removed");
  });

  test("strips SVG tags", () => {
    const input = "<svg onload='alert(1)'></svg>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<svg"), "SVG tag should be removed");
  });

  test("strips Math tags", () => {
    const input = "<math><mtext>test</mtext></math>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<math"), "Math tag should be removed");
  });

  test("strips event handlers", () => {
    const input = "<img src='test.jpg' onerror='alert(1)'>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("onerror"), "Event handler should be removed");
    assert(output.includes("<img"), "Image tag should remain");
  });

  test("strips javascript: URLs", () => {
    const input = "<a href='javascript:alert(1)'>Click</a>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("javascript:"), "JavaScript URL should be removed");
    assert(output.includes("<a"), "Anchor tag should remain");
  });

  test("strips vbscript: URLs", () => {
    const input = "<a href='vbscript:msgbox(1)'>Click</a>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("vbscript:"), "VBScript URL should be removed");
  });

  test("strips data:text/html URLs", () => {
    const input = "<a href='data:text/html,<script>alert(1)</script>'>Click</a>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("data:text/html"), "Data HTML URL should be removed");
  });

  test("preserves safe URLs (http, https, mailto)", () => {
    const input = "<a href='https://example.com'>Link</a>";
    const output = sanitizeMessageHtml(input);
    assert(output.includes("https://example.com"), "HTTPS URL should be preserved");
  });

  test("preserves safe URLs (data:image)", () => {
    const input = "<img src='data:image/png;base64,iVBORw0KGgo='>";
    const output = sanitizeMessageHtml(input);
    assert(output.includes("data:image/png"), "Data image URL should be preserved");
  });

  test("preserves cid: URLs", () => {
    const input = "<img src='cid:attachment123'>";
    const output = sanitizeMessageHtml(input);
    assert(output.includes("cid:attachment123"), "CID URL should be preserved");
  });

  test("handles nested malicious content", () => {
    const input = "<div><div><script>alert(1)</script></div></div>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<script"), "Nested script should be removed");
    assert(output.includes("<div"), "Div tags should remain");
  });

  test("handles mixed case tags", () => {
    const input = "<SCRIPT>alert(1)</SCRIPT>";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("<script"), "Mixed case script should be removed");
    assert(!output.includes("alert"), "Script content should be removed");
  });

  test("handles tags with extra whitespace", () => {
    const input = "< script >alert(1)</ script >";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("alert"), "Script with whitespace should be removed");
  });

  test("handles self-closing tags", () => {
    const input = "<img src='test.jpg' onerror='alert(1)' />";
    const output = sanitizeMessageHtml(input);
    assert(!output.includes("onerror"), "Event handler in self-closing tag should be removed");
  });

  test("preserves safe HTML content", () => {
    const input = "<p>Hello <strong>World</strong></p>";
    const output = sanitizeMessageHtml(input);
    assert(output.includes("<p>"), "Paragraph tag should remain");
    assert(output.includes("<strong>"), "Strong tag should remain");
    assert(output.includes("Hello"), "Text content should remain");
  });

  test("handles empty input", () => {
    const input = "";
    const output = sanitizeMessageHtml(input);
    assert.equal(output, "", "Empty input should return empty output");
  });

  test("handles input with only safe content", () => {
    const input = "<p>Safe content</p>";
    const output = sanitizeMessageHtml(input);
    assert.equal(output, input, "Safe content should remain unchanged");
  });
});