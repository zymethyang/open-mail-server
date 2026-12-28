import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../support/webConsole.js";
import { mcpToolCall, type McpCredentials } from "../../support/mcpClient.js";

const administrator: McpCredentials = { address: "ada@acme.test", password: "correct-horse" };
const member: McpCredentials = { address: "bea@acme.test", password: "member-horse" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function listOf(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(record) : [];
}

describe("MCP mail tools", () => {
  let consoleServer: RunningWebConsole;

  before(async () => {
    consoleServer = await startWebConsole();
    const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "correct-horse"
    });
    assert.equal(setup.status, 201);
    const created = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
      setup.cookieHeader
    );
    assert.equal(created.status, 201);
  });

  after(async () => {
    await consoleServer.stop();
  });

  it("lists the permanent folders of the authenticated mailbox", async () => {
    const view = await mcpToolCall(consoleServer.baseUrl, administrator, "list_folders", {});
    assert.equal(view.isError, false);
    const folders = listOf(view.data?.folders);
    const names = folders.map((folder) => String(folder.name));
    for (const expected of ["INBOX", "Sent", "Drafts", "Trash", "Junk"]) {
      assert.ok(names.includes(expected), expected);
    }
    const inbox = folders.find((folder) => folder.name === "INBOX");
    assert.equal(inbox?.messageCount, 0);
    assert.equal(inbox?.permanent, true);
  });

  it("sends a message that lands in the recipient inbox and can be read back", async () => {
    const sent = await mcpToolCall(consoleServer.baseUrl, administrator, "send_message", {
      to: "bea@acme.test",
      subject: "Hello from MCP",
      text: "Body delivered over the MCP endpoint."
    });
    assert.equal(sent.isError, false);
    assert.equal(sent.data?.sent, true);
    assert.deepEqual(sent.data?.localRecipients, ["bea@acme.test"]);

    const listed = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX" });
    assert.equal(listed.isError, false);
    const messages = listOf(listed.data?.messages);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].subject, "Hello from MCP");

    const read = await mcpToolCall(consoleServer.baseUrl, member, "read_message", {
      folder: "INBOX",
      identifier: String(messages[0].identifier)
    });
    assert.equal(read.isError, false);
    assert.equal(record(read.data?.headers).fromAddress, "ada@acme.test");
    assert.equal(read.data?.text, "Body delivered over the MCP endpoint.");
    assert.equal(read.data?.seen, false);
  });

  it("sends with CC and a small attachment that survives read-back", async () => {
    const attachmentContent = Buffer.from("attachment-over-mcp").toString("base64");
    const sent = await mcpToolCall(consoleServer.baseUrl, administrator, "send_message", {
      to: "bea@acme.test",
      copy: "carol@acme.test",
      subject: "With attachment",
      text: "See attached.",
      attachments: [{ fileName: "note.txt", contentType: "text/plain", contentEncoded: attachmentContent }]
    });
    assert.equal(sent.isError, false);
    assert.deepEqual(sent.data?.localRecipients, ["bea@acme.test"]);

    const listed = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX" });
    const messages = listOf(listed.data?.messages);
    const withAttachment = messages.find((message) => message.subject === "With attachment");
    assert.ok(withAttachment);
    const read = await mcpToolCall(consoleServer.baseUrl, member, "read_message", {
      folder: "INBOX",
      identifier: String(withAttachment.identifier)
    });
    const attachments = listOf(read.data?.attachments);
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0].fileName, "note.txt");
    assert.equal(attachments[0].contentOmitted, false);
    assert.equal(Buffer.from(String(attachments[0].contentEncoded), "base64").toString("utf8"), "attachment-over-mcp");
  });

  it("rejects a send with no recipients as a tool error", async () => {
    const view = await mcpToolCall(consoleServer.baseUrl, administrator, "send_message", { to: "  ", subject: "empty", text: "x" });
    assert.equal(view.status, 200);
    assert.equal(view.isError, true);
  });

  it("lists messages newest first and honors the limit", async () => {
    for (const subject of ["First", "Second", "Third"]) {
      const sent = await mcpToolCall(consoleServer.baseUrl, administrator, "send_message", {
        to: "bea@acme.test",
        subject,
        text: subject
      });
      assert.equal(sent.isError, false);
    }
    const limited = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX", limit: 2 });
    assert.equal(limited.isError, false);
    const messages = listOf(limited.data?.messages);
    assert.equal(messages.length, 2);
    assert.equal(messages[0].subject, "Third");
    assert.equal(messages[1].subject, "Second");
  });

  it("reports unknown folders and unknown identifiers as tool errors", async () => {
    const unknownFolder = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "Archive" });
    assert.equal(unknownFolder.isError, true);
    const unknownMessage = await mcpToolCall(consoleServer.baseUrl, member, "read_message", {
      folder: "INBOX",
      identifier: "000000000000000000000000"
    });
    assert.equal(unknownMessage.isError, true);
  });

  it("searches messages by subject across folders and with a folder filter", async () => {
    const all = await mcpToolCall(consoleServer.baseUrl, member, "search_messages", { query: "Second" });
    assert.equal(all.isError, false);
    const matches = listOf(all.data?.messages);
    assert.ok(matches.some((message) => message.subject === "Second"));

    const filtered = await mcpToolCall(consoleServer.baseUrl, member, "search_messages", { query: "Second", folder: "Trash" });
    assert.equal(filtered.isError, false);
    assert.equal(listOf(filtered.data?.messages).length, 0);

    const none = await mcpToolCall(consoleServer.baseUrl, member, "search_messages", { query: "zzz-not-present" });
    assert.equal(listOf(none.data?.messages).length, 0);
  });

  it("creates and lists drafts", async () => {
    const created = await mcpToolCall(consoleServer.baseUrl, member, "create_draft", {
      to: "ada@acme.test",
      subject: "Draft from MCP",
      text: "Draft body."
    });
    assert.equal(created.isError, false);
    const identifier = String(record(created.data?.draft).identifier);
    assert.ok(identifier);

    const listed = await mcpToolCall(consoleServer.baseUrl, member, "list_drafts", {});
    assert.equal(listed.isError, false);
    const drafts = listOf(listed.data?.drafts);
    assert.ok(drafts.some((draft) => String(draft.identifier) === identifier && draft.subject === "Draft from MCP"));
  });

  it("creates and deletes custom folders and protects permanent ones", async () => {
    const created = await mcpToolCall(consoleServer.baseUrl, member, "create_folder", { name: "Archive" });
    assert.equal(created.isError, false);
    assert.equal(record(created.data?.folder).name, "Archive");

    const listed = await mcpToolCall(consoleServer.baseUrl, member, "list_folders", {});
    assert.ok(listOf(listed.data?.folders).some((folder) => folder.name === "Archive"));

    const duplicate = await mcpToolCall(consoleServer.baseUrl, member, "create_folder", { name: "Archive" });
    assert.equal(duplicate.isError, true);

    const permanent = await mcpToolCall(consoleServer.baseUrl, member, "delete_folder", { name: "INBOX" });
    assert.equal(permanent.isError, true);

    const deleted = await mcpToolCall(consoleServer.baseUrl, member, "delete_folder", { name: "Archive" });
    assert.equal(deleted.isError, false);
    const afterDelete = await mcpToolCall(consoleServer.baseUrl, member, "list_folders", {});
    assert.equal(listOf(afterDelete.data?.folders).some((folder) => folder.name === "Archive"), false);
  });

  it("marks messages read and flagged, reporting unknown identifiers", async () => {
    const listed = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX" });
    const messages = listOf(listed.data?.messages);
    const identifier = String(messages[0].identifier);

    const marked = await mcpToolCall(consoleServer.baseUrl, member, "mark_messages", {
      folder: "INBOX",
      identifiers: [identifier, "000000000000000000000000"],
      seen: true,
      flagged: true
    });
    assert.equal(marked.isError, false);
    assert.equal(marked.data?.updated, 1);
    assert.deepEqual(marked.data?.notFound, ["000000000000000000000000"]);

    const afterMark = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX" });
    const updated = listOf(afterMark.data?.messages).find((message) => String(message.identifier) === identifier);
    assert.equal(updated?.seen, true);
    assert.equal(updated?.flagged, true);

    const noChange = await mcpToolCall(consoleServer.baseUrl, member, "mark_messages", {
      folder: "INBOX",
      identifiers: [identifier]
    });
    assert.equal(noChange.isError, true);
  });

  it("validates required tool arguments", async () => {
    const missingFolder = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", {});
    assert.equal(missingFolder.isError, true);
    const missingQuery = await mcpToolCall(consoleServer.baseUrl, member, "search_messages", {});
    assert.equal(missingQuery.isError, true);
    const badLimit = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX", limit: 5000 });
    assert.equal(badLimit.isError, true);
  });
});