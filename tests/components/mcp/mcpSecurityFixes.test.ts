import assert from "node:assert/strict";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { ActivityLogger } from "../../../src/components/activity/index.js";
import { scanFolderForSearch } from "../../../src/components/mcp/index.js";
import type { MessageRecord } from "../../../src/components/message/interfaces/mailTypes.js";
import { jsonRpcRequest, mcpPost, mcpToolCall, type McpCredentials } from "../../support/mcpClient.js";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../support/webConsole.js";

const credentials: McpCredentials = { address: "bea@acme.test", password: "member-horse" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function listOf(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(record) : [];
}

function stubMessage(identifier: string, uniqueIdentifier: number, text: string): MessageRecord {
  return {
    identifier,
    uniqueIdentifier,
    folderName: "inbox",
    fromName: "Sender",
    fromAddress: "sender@acme.test",
    toAddresses: ["bea@acme.test"],
    copyAddresses: [],
    subject: `Message ${uniqueIdentifier}`,
    date: new Date().toISOString(),
    messageIdentifierHeader: "",
    inReplyTo: "",
    seen: false,
    answered: false,
    flagged: false,
    deleted: false,
    draft: false,
    text,
    html: "",
    rawEncoded: "",
    rawSize: 0,
    attachments: []
  };
}

describe("MCP security review fixes (MCP-01..MCP-04)", () => {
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

  it("MCP-01: read_message strips active content from stored HTML", async () => {
    const seeded = await consoleServer.messageRepository.appendMessage("bea@acme.test", "inbox", {
      fromName: "Attacker",
      fromAddress: "attacker@evil.test",
      toAddresses: ["bea@acme.test"],
      copyAddresses: [],
      subject: "Evil HTML",
      text: "Hello",
      html: '<p onclick="steal()">Hi</p><script>alert(1)</script><iframe src="javascript:alert(2)"></iframe>',
      date: new Date().toISOString(),
      messageIdentifierHeader: "",
      inReplyTo: "",
      seen: false,
      answered: false,
      flagged: false,
      deleted: false,
      draft: false,
      rawEncoded: "",
      rawSize: 0,
      attachments: []
    });
    const read = await mcpToolCall(consoleServer.baseUrl, credentials, "read_message", {
      folder: "INBOX",
      identifier: seeded.identifier
    });
    assert.equal(read.isError, false);
    const html = String(read.data?.html ?? "");
    assert.equal(html.includes("<script"), false);
    assert.equal(html.includes("<iframe"), false);
    assert.equal(/on[a-z]+\s*=/i.test(html), false);
    assert.equal(html.includes("javascript:"), false);
    assert.equal(html.includes("Hi"), true);
  });

  it("MCP-02: unexpected internal errors become a generic -32603 and are logged server-side", async () => {
    const seeded = await consoleServer.messageRepository.appendMessage("bea@acme.test", "drafts", {
      fromName: "Bea Member",
      fromAddress: "bea@acme.test",
      toAddresses: ["ada@acme.test"],
      copyAddresses: [],
      subject: "Will be corrupted",
      text: "body",
      html: "",
      date: new Date().toISOString(),
      messageIdentifierHeader: "",
      inReplyTo: "",
      seen: true,
      answered: false,
      flagged: false,
      deleted: false,
      draft: true,
      rawEncoded: "",
      rawSize: 0,
      attachments: []
    });
    const recordPath = path.join(consoleServer.storageDirectory, "mailboxes", "bea@acme.test", "drafts", `${seeded.identifier}.json`);
    const originalContents = await readFile(recordPath, "utf8");
    await writeFile(recordPath, "{corrupted-not-json", "utf8");

    const captured: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      captured.push(args);
    };
    let response;
    try {
      response = await mcpPost(
        consoleServer.baseUrl,
        credentials,
        jsonRpcRequest("tools/call", { name: "read_message", arguments: { folder: "Drafts", identifier: seeded.identifier } })
      );
    } finally {
      console.error = originalError;
      // Restore the record so later tests in this suite see an intact mailbox.
      await writeFile(recordPath, originalContents, "utf8");
    }

    assert.equal(response.status, 200);
    const error = record(response.payload.error);
    assert.equal(error.code, -32603);
    assert.equal(error.message, "Tool execution failed");
    assert.equal(response.text.includes(recordPath), false);
    assert.equal(response.text.includes("corrupted-not-json"), false);
    assert.ok(captured.length >= 1, "the unexpected error was logged server-side");
    const logged = captured.flat().map(String).join(" ");
    assert.match(logged, /read_message/);
    assert.match(logged, /bea@acme\.test/);
  });

  it("MCP-02: known user-facing errors stay friendly and are not logged as internal failures", async () => {
    const captured: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      captured.push(args);
    };
    let view;
    try {
      view = await mcpToolCall(consoleServer.baseUrl, credentials, "list_messages", { folder: "no-such-folder" });
    } finally {
      console.error = originalError;
    }
    assert.equal(view.isError, true);
    const content = record(Array.isArray(record(view.payload.result).content) ? (record(view.payload.result).content as unknown[])[0] : {});
    assert.match(String(content.text), /Unknown folder/);
    assert.equal(captured.length, 0, "expected errors are not logged as internal failures");
  });

  it("MCP-03: failed MCP authentications produce activity records with address and remote address, never the password", async () => {
    const probe = { address: "probe@acme.test", password: "secret-probe-password" };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await mcpPost(consoleServer.baseUrl, probe, jsonRpcRequest("initialize", {}));
      assert.equal(response.status, 401);
    }
    const activityLogger = new ActivityLogger(consoleServer.storageDirectory);
    const events = await activityLogger.query({ protocol: "web", result: "rejected", search: "probe@acme.test", limit: 10 });
    assert.ok(events.length >= 3, `expected at least 3 rejected records, got ${events.length}`);
    for (const event of events) {
      assert.equal(event.action, "sign-in");
      assert.equal(event.mailboxAddress, "probe@acme.test");
      assert.ok(event.remoteAddress.length > 0, "remote address is recorded");
      assert.equal(JSON.stringify(event).includes("secret-probe-password"), false);
    }
  });

  it("MCP-04: the per-folder scan is bounded and reports partial scans", async () => {
    const messages = [1, 2, 3, 4, 5].map((number) => stubMessage(`${String(number).repeat(24).slice(0, 24)}`, number, `Body number ${number}`));
    let bodyReads = 0;
    const stubRepository = {
      async listMessages() {
        return messages;
      },
      async readMessage(_address: string, _folder: string, identifier: string) {
        bodyReads += 1;
        const found = messages.find((message) => message.identifier === identifier);
        if (!found) {
          throw Object.assign(new Error("Message not found"), { statusCode: 404 });
        }
        return found;
      }
    };

    const truncated = await scanFolderForSearch(stubRepository, "bea@acme.test", "inbox", "not-present-anywhere", 2);
    assert.equal(truncated.partial, true);
    assert.equal(truncated.scanned, 2);
    assert.equal(bodyReads, 2, "only the scan window is read from storage");

    const bodyMatch = await scanFolderForSearch(stubRepository, "bea@acme.test", "inbox", "Body number 5", 5);
    assert.equal(bodyMatch.partial, false);
    assert.equal(bodyMatch.matches.length, 1);
    assert.equal(bodyMatch.matches[0].identifier, messages[4].identifier);
  });

  it("MCP-04: search_messages reports partial: false for a fully scanned small mailbox", async () => {
    const view = await mcpToolCall(consoleServer.baseUrl, credentials, "search_messages", { query: "zzz-absent-term" });
    assert.equal(view.isError, false);
    assert.equal(view.data?.partial, false);
    assert.equal(listOf(view.data?.messages).length, 0);
  });
});