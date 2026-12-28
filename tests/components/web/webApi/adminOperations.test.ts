import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { writeJson } from "../../../../src/components/jsonFile/index.js";
import { requestJson } from "../../../support/webConsole.js";
import { arrayOf, record } from "./helpers.js";
import { replayStateThroughTest3, type WebApiTestState } from "./setup.js";

describe("web console interface - admin operations", { concurrency: 1 }, () => {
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

  it("delivers carbon copies and blind copies without revealing the blind copy", async () => {
    const createdCopy = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "cy@acme.test", displayName: "Cy Copy", password: "copy-horse" },
      state.administratorCookie
    );
    assert.equal(createdCopy.status, 201);
    const createdBlind = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "dee@acme.test", displayName: "Dee Hidden", password: "blind-horse" },
      state.administratorCookie
    );
    assert.equal(createdBlind.status, 201);
    const copySignIn = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "cy@acme.test",
      password: "copy-horse"
    });
    const blindSignIn = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "dee@acme.test",
      password: "blind-horse"
    });
    assert.equal(copySignIn.status, 200);
    assert.equal(blindSignIn.status, 200);

    const invalidBlind = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "cy@acme.test", copy: "dee@acme.test", blindCopy: "not-an-address", subject: "Bad blind copy", text: "Hi" },
      state.administratorCookie
    );
    assert.equal(invalidBlind.status, 400);
    const missingTo = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "", copy: "cy@acme.test", blindCopy: "dee@acme.test", subject: "Only copies", text: "Hi" },
      state.administratorCookie
    );
    assert.equal(missingTo.status, 400);

    const recipientsBefore = state.consoleServer.sink.envelopeRecipients.length;
    const sent = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      {
        to: "cy@acme.test, person@example.test",
        copy: "dee@acme.test, second@example.test",
        blindCopy: "bea@acme.test, hidden@example.test",
        subject: "Copies and hidden copies",
        text: "Everyone who should receive this can read it."
      },
      state.administratorCookie
    );
    assert.equal(sent.status, 201);
    assert.deepEqual([...(sent.payload.localRecipients as string[])].sort(), ["bea@acme.test", "cy@acme.test", "dee@acme.test"]);
    assert.deepEqual([...(sent.payload.externalRecipients as string[])].sort(), ["hidden@example.test", "person@example.test", "second@example.test"]);
    await waitForOutbound("Copies and hidden copies");
    const envelope = state.consoleServer.sink.envelopeRecipients.slice(recipientsBefore).join("\n").toLowerCase();
    assert.equal(envelope.includes("person@example.test"), true);
    assert.equal(envelope.includes("second@example.test"), true);
    assert.equal(envelope.includes("hidden@example.test"), true);
    const outbound = state.consoleServer.sink.messages.find((message) => message.includes("Copies and hidden copies")) || "";
    assert.equal(outbound.toLowerCase().includes("bcc:"), false);
    assert.equal(outbound.toLowerCase().includes("cc:"), true);
    assert.equal(outbound.toLowerCase().includes("dee@acme.test"), true);
    assert.equal(outbound.toLowerCase().includes("hidden@example.test"), false);

    async function inboxCopies(cookie: string): Promise<string[]> {
      const list = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/inbox/messages?search=Copies%20and%20hidden", undefined, cookie);
      assert.equal(list.status, 200);
      assert.equal(arrayOf(list.payload.messages).length, 1);
      return arrayOf(record(arrayOf(list.payload.messages)[0]).copyAddresses).map(String);
    }
    const expectedCopies = ["dee@acme.test", "second@example.test"];
    assert.deepEqual(await inboxCopies(copySignIn.cookieHeader), expectedCopies);
    assert.deepEqual(await inboxCopies(blindSignIn.cookieHeader), expectedCopies);
    assert.deepEqual(await inboxCopies(state.memberCookie), expectedCopies);
    const sentFolder = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/sent/messages?search=Copies%20and%20hidden", undefined, state.administratorCookie);
    assert.equal(arrayOf(sentFolder.payload.messages).length, 1);
    assert.deepEqual(arrayOf(record(arrayOf(sentFolder.payload.messages)[0]).copyAddresses).map(String), expectedCopies);

    const duplicate = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/messages",
      { to: "cy@acme.test", copy: "cy@acme.test", blindCopy: "cy@acme.test", subject: "One mailbox once", text: "Do not duplicate." },
      state.administratorCookie
    );
    assert.equal(duplicate.status, 201);
    assert.deepEqual(duplicate.payload.localRecipients, ["cy@acme.test"]);
    const once = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders/inbox/messages?search=One%20mailbox%20once", undefined, copySignIn.cookieHeader);
    assert.equal(arrayOf(once.payload.messages).length, 1);

    const draft = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/drafts",
      { to: "cy@acme.test", copy: "dee@acme.test", subject: "Draft copies", text: "Keep the copy" },
      state.administratorCookie
    );
    assert.equal(draft.status, 201);
    assert.deepEqual(arrayOf(record(draft.payload.message).copyAddresses).map(String), ["dee@acme.test"]);
  });

  it("lists failed email and resends the selection or every waiting message", async () => {
    const unsigned = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/failed-email");
    assert.equal(unsigned.status, 401);
    const unsignedResend = await requestJson(state.consoleServer.baseUrl, "POST", "/api/admin/failed-email/resend", { identifiers: [] });
    assert.equal(unsignedResend.status, 401);
    const forbidden = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/failed-email", undefined, state.memberCookie);
    assert.equal(forbidden.status, 403);
    const forbiddenResend = await requestJson(state.consoleServer.baseUrl, "POST", "/api/admin/failed-email/resend", { identifiers: [] }, state.memberCookie);
    assert.equal(forbiddenResend.status, 403);
    const malformed = await requestJson(state.consoleServer.baseUrl, "POST", "/api/admin/failed-email/resend", { identifiers: "all" }, state.administratorCookie);
    assert.equal(malformed.status, 400);
    const missingList = await requestJson(state.consoleServer.baseUrl, "POST", "/api/admin/failed-email/resend", {}, state.administratorCookie);
    assert.equal(missingList.status, 400);

    const queueDirectory = path.join(state.consoleServer.storageDirectory, "outbound-queue");
    const firstIdentifier = "webfailure00000001";
    const secondIdentifier = "webfailure00000002";
    await writeJson(path.join(queueDirectory, `${firstIdentifier}.json`), queuedWebFailure(firstIdentifier, "one@example.test", "Web first failure"));
    await writeJson(path.join(queueDirectory, `${secondIdentifier}.json`), queuedWebFailure(secondIdentifier, "two@example.test", "Web second failure"));

    const listed = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/failed-email", undefined, state.administratorCookie);
    assert.equal(listed.status, 200);
    const messages = arrayOf(listed.payload.messages).map((message) => record(message));
    assert.deepEqual(messages.map((message) => String(message.subject)).sort(), ["Web first failure", "Web second failure"]);
    assert.equal(JSON.stringify(listed.payload).includes("rawEncoded"), false);

    const before = state.consoleServer.sink.messages.length;
    const selected = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/failed-email/resend",
      { identifiers: [` ${firstIdentifier} `, firstIdentifier] },
      state.administratorCookie
    );
    assert.equal(selected.status, 200);
    assert.deepEqual(selected.payload.sent, [firstIdentifier]);
    assert.equal(state.consoleServer.sink.messages.slice(before).filter((message) => message.includes("Web first failure")).length, 1);
    assert.deepEqual(arrayOf(selected.payload.stillWaiting).map((message) => String(record(message).identifier)), [secondIdentifier]);
    assert.equal(state.consoleServer.sink.messages.slice(before).some((message) => message.includes("Web first failure")), true);
    assert.equal(state.consoleServer.sink.messages.slice(before).some((message) => message.includes("Web second failure")), false);

    const missing = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/failed-email/resend",
      { identifiers: ["missing-message"] },
      state.administratorCookie
    );
    assert.equal(missing.status, 404);
    const remaining = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/failed-email", undefined, state.administratorCookie);
    assert.equal(arrayOf(remaining.payload.messages).length, 1);

    const everyMessage = await requestJson(state.consoleServer.baseUrl, "POST", "/api/admin/failed-email/resend", { identifiers: [] }, state.administratorCookie);
    assert.equal(everyMessage.status, 200);
    assert.deepEqual(everyMessage.payload.sent, [secondIdentifier]);
    assert.deepEqual(everyMessage.payload.stillWaiting, []);
    assert.equal(state.consoleServer.sink.messages.some((message) => message.includes("Web second failure")), true);
    const empty = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/failed-email", undefined, state.administratorCookie);
    assert.deepEqual(empty.payload.messages, []);
  });
});

function queuedWebFailure(identifier: string, recipient: string, subject: string) {
  return {
    identifier,
    serverDomain: "acme.test",
    senderAddress: "ada@acme.test",
    authenticatedAddress: "ada@acme.test",
    recipientAddresses: [recipient],
    rawEncoded: Buffer.from(`From: ada@acme.test\r\nTo: ${recipient}\r\nSubject: ${subject}\r\n\r\nPlease retry\r\n`).toString("base64"),
    attempts: 1,
    nextAttemptAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    lastError: "The other mail server is down"
  };
}