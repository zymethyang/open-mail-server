import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { HttpError } from "../../../src/components/httpError/index.js";
import { assertNoForeignMailboxTarget, mcpToolCatalog } from "../../../src/components/mcp/index.js";
import { jsonRpcRequest, mcpPost, mcpToolCall, type McpCredentials } from "../../support/mcpClient.js";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../support/webConsole.js";

const administrator: McpCredentials = { address: "ada@acme.test", password: "correct-horse" };
const member: McpCredentials = { address: "bea@acme.test", password: "member-horse" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function listOf(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(record) : [];
}

describe("MCP mailbox isolation", () => {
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

  it("the isolation guard rejects foreign mailbox targets and allows the authenticated one", () => {
    assert.throws(
      () => assertNoForeignMailboxTarget({ address: "bea@acme.test" }, "ada@acme.test"),
      (error: unknown) => error instanceof HttpError && error.statusCode === 403
    );
    assert.doesNotThrow(() => assertNoForeignMailboxTarget({ address: "ADA@Acme.TEST " }, "ada@acme.test"));
    assert.doesNotThrow(() => assertNoForeignMailboxTarget({ folder: "INBOX" }, "ada@acme.test"));
    assert.doesNotThrow(() => assertNoForeignMailboxTarget({ address: 42 }, "ada@acme.test"));
    for (const key of ["mailbox", "mailboxAddress", "ownerAddress"]) {
      assert.throws(
        () => assertNoForeignMailboxTarget({ [key]: "bea@acme.test" }, "ada@acme.test"),
        (error: unknown) => error instanceof HttpError && error.statusCode === 403,
        key
      );
    }
  });

  it("no tool schema exposes a mailbox address parameter", () => {
    const forbidden = new Set(["address", "mailbox", "mailboxAddress", "ownerAddress", "from", "fromAddress"]);
    for (const tool of mcpToolCatalog) {
      const schema = record(tool.inputSchema);
      const properties = record(schema.properties);
      for (const key of Object.keys(properties)) {
        assert.equal(forbidden.has(key), false, `${tool.name} exposes ${key}`);
      }
    }
  });

  it("rejects every tool call that tries to address another mailbox with 403", async () => {
    const toolNames = mcpToolCatalog.map((tool) => tool.name);
    for (const toolName of toolNames) {
      const response = await mcpPost(
        consoleServer.baseUrl,
        administrator,
        jsonRpcRequest("tools/call", { name: toolName, arguments: { address: "bea@acme.test" } })
      );
      assert.equal(response.status, 403, toolName);
      assert.equal(record(response.payload).error, "Mailbox operations are limited to the authenticated mailbox");
    }
  });

  it("allows the argument when it names the authenticated mailbox itself", async () => {
    const response = await mcpToolCall(consoleServer.baseUrl, administrator, "list_messages", {
      folder: "INBOX",
      address: "ada@acme.test"
    });
    assert.equal(response.status, 200);
    assert.equal(response.isError, false);
  });

  it("keeps message contents private: one user cannot read another user's message", async () => {
    const sent = await mcpToolCall(consoleServer.baseUrl, administrator, "send_message", {
      to: "bea@acme.test",
      subject: "Private to Bea",
      text: "Secret body only Bea may read."
    });
    assert.equal(sent.isError, false);

    const beaInbox = await mcpToolCall(consoleServer.baseUrl, member, "list_messages", { folder: "INBOX" });
    const beaMessages = listOf(beaInbox.data?.messages);
    const privateMessage = beaMessages.find((message) => message.subject === "Private to Bea");
    assert.ok(privateMessage);
    const identifier = String(privateMessage.identifier);

    const adaInbox = await mcpToolCall(consoleServer.baseUrl, administrator, "list_messages", { folder: "INBOX" });
    assert.equal(listOf(adaInbox.data?.messages).some((message) => String(message.identifier) === identifier), false);

    const stolen = await mcpToolCall(consoleServer.baseUrl, administrator, "read_message", { folder: "INBOX", identifier });
    assert.equal(stolen.isError, true);
    assert.match(String(extractErrorText(stolen)), /not found/i);

    // Ada legitimately holds her own copy in Sent (delivery saves one for the
    // authenticated sender), so the privacy check searches her Inbox only.
    const adaSearch = await mcpToolCall(consoleServer.baseUrl, administrator, "search_messages", { query: "Secret body", folder: "INBOX" });
    assert.equal(listOf(adaSearch.data?.messages).length, 0);
  });

  it("keeps drafts private between mailboxes", async () => {
    const created = await mcpToolCall(consoleServer.baseUrl, member, "create_draft", {
      to: "ada@acme.test",
      subject: "Bea private draft",
      text: "Draft only Bea can see."
    });
    assert.equal(created.isError, false);

    const adaDrafts = await mcpToolCall(consoleServer.baseUrl, administrator, "list_drafts", {});
    assert.equal(listOf(adaDrafts.data?.drafts).some((draft) => draft.subject === "Bea private draft"), false);

    const adaSearch = await mcpToolCall(consoleServer.baseUrl, administrator, "search_messages", { query: "Bea private draft" });
    assert.equal(listOf(adaSearch.data?.messages).length, 0);
  });

  it("scopes administrators to their own mailbox like every other user", async () => {
    const sent = await mcpToolCall(consoleServer.baseUrl, member, "send_message", {
      to: "ada@acme.test",
      subject: "From Bea to the admin",
      text: "Admin must not gain access to Bea's mailbox."
    });
    assert.equal(sent.isError, false);

    const adaInbox = await mcpToolCall(consoleServer.baseUrl, administrator, "list_messages", { folder: "INBOX" });
    const adaMessages = listOf(adaInbox.data?.messages);
    assert.ok(adaMessages.some((message) => message.subject === "From Bea to the admin"));
    const fromBea = adaMessages.find((message) => message.subject === "From Bea to the admin");
    assert.equal(record(fromBea?.from).address, "bea@acme.test");

    const beaFolders = await mcpToolCall(consoleServer.baseUrl, member, "list_folders", {});
    const adaFolders = await mcpToolCall(consoleServer.baseUrl, administrator, "list_folders", {});
    assert.equal(listOf(beaFolders.data?.folders).length, listOf(adaFolders.data?.folders).length);

    const adminCannotTouchBeaFolder = await mcpToolCall(consoleServer.baseUrl, administrator, "mark_messages", {
      folder: "INBOX",
      identifiers: ["000000000000000000000000"],
      seen: true
    });
    assert.equal(adminCannotTouchBeaFolder.isError, false);
    assert.equal(adminCannotTouchBeaFolder.data?.updated, 0);
    assert.deepEqual(adminCannotTouchBeaFolder.data?.notFound, ["000000000000000000000000"]);
  });

  it("never echoes credentials in responses or errors", async () => {
    const wrongPassword = await mcpPost(consoleServer.baseUrl, { address: "ada@acme.test", password: "super-secret-wrong" }, jsonRpcRequest("initialize", {}));
    assert.equal(wrongPassword.status, 401);
    assert.equal(wrongPassword.text.includes("super-secret-wrong"), false);
    const foreign = await mcpPost(
      consoleServer.baseUrl,
      administrator,
      jsonRpcRequest("tools/call", { name: "list_messages", arguments: { folder: "INBOX", mailbox: "bea@acme.test" } })
    );
    assert.equal(foreign.status, 403);
    assert.equal(foreign.text.includes("correct-horse"), false);
  });
});

function extractErrorText(view: { data: Record<string, unknown> | null; payload: Record<string, unknown> }): unknown {
  const content = Array.isArray(record(view.payload.result).content)
    ? (record(view.payload.result).content as Array<Record<string, unknown>>)
    : [];
  return record(content[0]).text;
}