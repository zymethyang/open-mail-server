import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { requestJson } from "../../../support/webConsole.js";
import { arrayOf, record } from "./helpers.js";
import { replayStateThroughTest3, type WebApiTestState } from "./setup.js";

describe("web console interface - messages", { concurrency: 1 }, () => {
  let state: WebApiTestState;

  before(async () => {
    state = await replayStateThroughTest3();
  });

  after(async () => {
    await state.consoleServer.stop();
  });

  async function waitForOutbound(text: string): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < 4000) {
      if (state.consoleServer.sink.messages.some((message) => message.includes(text))) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it("saves drafts, delivers mail, and manages a message", async () => {
    const missingRecipient = await requestJson(state.consoleServer.baseUrl, "POST", "/api/messages", { to: "", subject: "Empty", text: "Hi" }, state.administratorCookie);
    assert.equal(missingRecipient.status, 400);
    const invalidCopy = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "bea@acme.test", copy: "not-an-address", subject: "Copy", text: "Hi" },
      state.administratorCookie
    );
    assert.equal(invalidCopy.status, 400);
    const invalidAttachment = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "bea@acme.test", subject: "Bad", text: "Hi", attachments: ["nope"] },
      state.administratorCookie
    );
    assert.equal(invalidAttachment.status, 400);
    const largeAttachment = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      {
        to: "bea@acme.test",
        subject: "Large",
        text: "Hi",
        attachments: [{ fileName: "big.bin", contentType: "application/octet-stream", contentEncoded: Buffer.alloc(5000).toString("base64") }]
      },
      state.administratorCookie
    );
    assert.equal(largeAttachment.status, 413);

    const draft = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/drafts",
      { to: "bea@acme.test", subject: "Draft note", text: "Not sent", html: "<p>Not sent</p><script>alert(1)</script>" },
      state.administratorCookie
    );
    assert.equal(draft.status, 201);
    assert.equal(record(draft.payload.message).folderName, "drafts");
    const drafts = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/drafts/messages", undefined, state.administratorCookie);
    assert.equal(arrayOf(drafts.payload.messages).length, 1);

    const sent = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      {
        to: "bea@acme.test",
        copy: "",
        blindCopy: "",
        subject: "Protocol check",
        text: "Hello from the console",
        html: "<p>Hello</p><script>alert(1)</script>",
        attachments: [{ fileName: "note.txt", contentType: "text/plain", contentEncoded: Buffer.from("note").toString("base64") }]
      },
      state.administratorCookie
    );
    assert.equal(sent.status, 201);
    assert.deepEqual(sent.payload.localRecipients, ["bea@acme.test"]);
    const outside = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "person@example.test", subject: "Outbound", text: "Leaving the building" },
      state.administratorCookie
    );
    assert.equal(outside.status, 201);
    assert.deepEqual(outside.payload.queuedRecipients, ["person@example.test"]);
    await waitForOutbound("Leaving the building");
    assert.equal(state.consoleServer.sink.messages.some((message) => message.includes("Leaving the building")), true);

    const memberInbox = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/inbox/messages?search=Protocol", undefined, state.memberCookie);
    assert.equal(arrayOf(memberInbox.payload.messages).length, 1);
    const summary = record(arrayOf(memberInbox.payload.messages)[0]);
    const identifier = String(summary.identifier);
    const message = await requestJson(state.consoleServer.baseUrl, "GET", `/api/folders/inbox/messages/${identifier}`, undefined, state.memberCookie);
    assert.equal(message.status, 200);
    assert.equal(record(message.payload.message).text, "Hello from the console");
    assert.equal(String(record(message.payload.message).html).includes("script"), false);
    assert.equal(record(message.payload.message).seen, true);
    const crossSite = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/session",
      { address: "ada@acme.test", password: "another-horse" },
      "",
      { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" }
    );
    assert.equal(crossSite.status, 403);
    const attachment = await fetch(`${state.consoleServer.baseUrl}/api/folders/inbox/messages/${identifier}/attachments/0`, {
      headers: { Cookie: state.memberCookie }
    });
    assert.equal(attachment.status, 200);
    assert.equal(attachment.headers.get("content-type"), "application/octet-stream");
    assert.match(attachment.headers.get("content-disposition") || "", /^attachment;/);
    assert.match(attachment.headers.get("content-security-policy") || "", /sandbox/);
    assert.equal(await attachment.text(), "note");
    const missingAttachment = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${identifier}/attachments/3`,
      undefined,
      state.memberCookie
    );
    assert.equal(missingAttachment.status, 404);

    const flagged = await requestJson(
      state.consoleServer.baseUrl,
      "PATCH",
      `/api/folders/inbox/messages/${identifier}`,
      { flagged: true, seen: false },
      state.memberCookie
    );
    assert.equal(record(flagged.payload.message).flagged, true);
    const removed = await requestJson(state.consoleServer.baseUrl, "DELETE", `/api/folders/inbox/messages/${identifier}`, undefined, state.memberCookie);
    assert.equal(removed.status, 200);
    const trash = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/trash/messages", undefined, state.memberCookie);
    const trashed = record(arrayOf(trash.payload.messages)[0]);
    const deleted = await requestJson(
      state.consoleServer.baseUrl,
      "DELETE",
      `/api/folders/trash/messages/${String(trashed.identifier)}`,
      undefined,
      state.memberCookie
    );
    assert.equal(deleted.status, 200);
    assert.equal(arrayOf((await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/trash/messages", undefined, state.memberCookie)).payload.messages).length, 0);

    await state.consoleServer.messageRepository.appendMessage("bea@acme.test", "inbox", {
      fromName: 'Ada Nguyen"',
      fromAddress: "ada@acme.test",
      toAddresses: ["bea@acme.test"],
      copyAddresses: [],
      subject: "Quoted",
      text: "Name",
      html: "",
      date: new Date().toISOString(),
      messageIdentifierHeader: "<quoted@acme.test>",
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
    const quoted = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/inbox/messages?search=Quoted", undefined, state.memberCookie);
    assert.equal(record(arrayOf(quoted.payload.messages)[0]).fromName, "Ada Nguyen");
  });

  it("rejects a bad request and records activity", async () => {
    const origin = await fetch(`${state.consoleServer.baseUrl}/api/session`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ address: "ada@acme.test", password: "another-horse" })
    });
    assert.equal(origin.status, 403);
    const invalid = await fetch(`${state.consoleServer.baseUrl}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not-json"
    });
    assert.equal(invalid.status, 400);
    const missing = await requestJson(state.consoleServer.baseUrl, "GET", "/api/missing", undefined, state.administratorCookie);
    assert.equal(missing.status, 404);
    const summary = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/activity/summary", undefined, state.administratorCookie);
    assert.equal(summary.status, 200);
    assert.equal(Array.isArray(summary.payload.days), true);
    const memberSummary = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/activity/summary", undefined, state.memberCookie);
    assert.equal(memberSummary.status, 403);
    const events = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/activity?search=Protocol", undefined, state.administratorCookie);
    assert.equal(events.status, 200);
    assert.equal(arrayOf(events.payload.events).length > 0, true);
  });

  it("sends as the signed-in mailbox when the request names another mailbox", async () => {
    const forged = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      {
        to: "ada@acme.test",
        subject: "Claimed identity",
        text: "This body asks to look like Ada",
        from: "ada@acme.test",
        fromAddress: "ada@acme.test",
        fromName: "Ada Admin",
        sender: "ada@acme.test"
      },
      state.memberCookie
    );
    assert.equal(forged.status, 201);
    const administratorInbox = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/inbox/messages?search=Claimed", undefined, state.administratorCookie);
    const delivered = record(arrayOf(administratorInbox.payload.messages)[0]);
    assert.equal(delivered.subject, "Claimed identity");
    assert.equal(delivered.fromAddress, "bea@acme.test");
    assert.equal(delivered.fromName, "Bea Member");
    const memberSent = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/sent/messages?search=Claimed", undefined, state.memberCookie);
    assert.equal(record(arrayOf(memberSent.payload.messages)[0]).fromAddress, "bea@acme.test");
    const administratorSent = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/sent/messages?search=Claimed", undefined, state.administratorCookie);
    assert.equal(arrayOf(administratorSent.payload.messages).length, 0);

    const forgedDraft = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/drafts",
      { to: "ada@acme.test", subject: "Draft identity", text: "Not sent", fromAddress: "ada@acme.test", fromName: "Ada Admin" },
      state.memberCookie
    );
    assert.equal(forgedDraft.status, 201);
    assert.equal(record(forgedDraft.payload.message).fromAddress, "bea@acme.test");
    assert.equal(record(forgedDraft.payload.message).fromName, "Bea Member");
  });

  it("keeps each mailbox private to the signed-in user", async () => {
    const memberMessage = await state.consoleServer.messageRepository.appendMessage(
      "bea@acme.test",
      "inbox",
      privateMessage("ada@acme.test", "bea@acme.test", "Only for Bea", "Bea private body")
    );
    const administratorMessage = await state.consoleServer.messageRepository.appendMessage(
      "ada@acme.test",
      "inbox",
      privateMessage("bea@acme.test", "ada@acme.test", "Only for Ada", "Ada private body")
    );

    const administratorSearch = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      "/api/folders/inbox/messages?search=Only%20for%20Bea&address=bea@acme.test",
      undefined,
      state.administratorCookie
    );
    assert.equal(administratorSearch.status, 200);
    assert.equal(JSON.stringify(administratorSearch.payload).includes("Bea private body"), false);
    assert.equal(arrayOf(administratorSearch.payload.messages).length, 0);

    const memberSearch = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      "/api/folders/inbox/messages?search=Only%20for%20Ada",
      undefined,
      state.memberCookie
    );
    assert.equal(memberSearch.status, 200);
    assert.equal(JSON.stringify(memberSearch.payload).includes("Ada private body"), false);
    assert.equal(arrayOf(memberSearch.payload.messages).length, 0);

    const administratorOpen = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${memberMessage.identifier}`,
      undefined,
      state.administratorCookie
    );
    assert.equal(administratorOpen.status, 404);
    const memberOpen = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${administratorMessage.identifier}`,
      undefined,
      state.memberCookie
    );
    assert.equal(memberOpen.status, 404);

    const administratorAttachment = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${memberMessage.identifier}/attachments/0`,
      undefined,
      state.administratorCookie
    );
    assert.equal(administratorAttachment.status, 404);
    const administratorChange = await requestJson(
      state.consoleServer.baseUrl,
      "PATCH",
      `/api/folders/inbox/messages/${memberMessage.identifier}`,
      { seen: true },
      state.administratorCookie
    );
    assert.equal(administratorChange.status, 404);
    const memberDelete = await requestJson(
      state.consoleServer.baseUrl,
      "DELETE",
      `/api/folders/inbox/messages/${administratorMessage.identifier}`,
      undefined,
      state.memberCookie
    );
    assert.equal(memberDelete.status, 404);

    const crossedFolder = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/${encodeURIComponent("../bea@acme.test/inbox")}/messages`,
      undefined,
      state.administratorCookie
    );
    assert.equal(crossedFolder.status, 404);
    const namedMailbox = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      "/api/admin/mailboxes/bea@acme.test/messages",
      undefined,
      state.administratorCookie
    );
    assert.equal(namedMailbox.status, 404);

    const memberInbox = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      "/api/folders/inbox/messages?search=Only%20for%20Bea",
      undefined,
      state.memberCookie
    );
    assert.equal(record(arrayOf(memberInbox.payload.messages)[0]).text, undefined);
    const memberRead = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${memberMessage.identifier}`,
      undefined,
      state.memberCookie
    );
    assert.equal(record(memberRead.payload.message).text, "Bea private body");
    const administratorInbox = await requestJson(
      state.consoleServer.baseUrl,
      "GET",
      `/api/folders/inbox/messages/${administratorMessage.identifier}`,
      undefined,
      state.administratorCookie
    );
    assert.equal(record(administratorInbox.payload.message).text, "Ada private body");
  });
});

function privateMessage(fromAddress: string, toAddress: string, subject: string, text: string) {
  return {
    fromName: fromAddress,
    fromAddress,
    toAddresses: [toAddress],
    copyAddresses: [],
    subject,
    text,
    html: "",
    date: new Date().toISOString(),
    messageIdentifierHeader: `<${subject.replace(/\s/g, "-")}@acme.test>`,
    inReplyTo: "",
    seen: false,
    answered: false,
    flagged: false,
    deleted: false,
    draft: false,
    rawEncoded: "",
    rawSize: text.length,
    attachments: []
  };
}