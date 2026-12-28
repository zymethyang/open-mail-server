import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConsoleBrowser } from "../../support/consoleBrowser.js";
import { requestJson, startWebConsole } from "../../support/webConsole.js";

const company = {
  organizationName: "Acme",
  domain: "acme.test",
  publicAddress: "203.0.113.10",
  displayName: "Ada Admin",
  address: "ada@acme.test",
  password: "correct-horse"
};

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(browser: ConsoleBrowser, description: string, expression: string): Promise<string> {
  const started = Date.now();
  let latest = "";
  while (Date.now() - started < 15000) {
    const value = await browser.script(expression);
    latest = typeof value === "string" ? value : "";
    if (latest && latest !== "waiting") {
      return latest;
    }
    await delay(150);
  }
  throw new Error(`${description}. The page reported ${latest || "nothing"}`);
}

// WS3-01 regression: after a compose+send the client used to read the just-sent
// message with a display-cased or stale folder name, which 404'd because the
// server resolves folder names exactly. The read must come back 200 (or not be
// issued against an unknown folder) and the sent message must render.
describe("compose+send reads the sent message without a 404 (WS3-01 regression)", () => {
  it("sends from the mailbox UI and every folder-addressed read succeeds", { timeout: 180000 }, async () => {
    const consoleServer = await startWebConsole();
    const browser = await ConsoleBrowser.open();
    try {
      const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", company);
      assert.equal(setup.status, 201);
      const member = await requestJson(
        consoleServer.baseUrl,
        "POST",
        "/api/admin/mailboxes",
        { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
        setup.cookieHeader
      );
      assert.equal(member.status, 201);

      await browser.openAddress(`${consoleServer.baseUrl}/`);
      await browser.signIn("bea@acme.test", "member-horse");
      await browser.followPath("/mailbox");
      await browser.waitUntil("The mailbox should open", (page) => page.mailboxOpen && page.pathName.startsWith("/mailbox"));

      // Instrument fetch so every folder-addressed read is recorded with its status.
      await browser.script(`(() => {
        window.__folderReads = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
          const target = args[0] instanceof Request ? args[0].url : String(args[0]);
          const response = await originalFetch(...args);
          if (target.includes("/api/folders/")) {
            window.__folderReads.push({ url: target, status: response.status });
          }
          return response;
        };
        return "instrumented";
      })()`);

      await browser.press("#compose-button");
      await waitFor(browser, "Compose should open", `document.querySelector("#compose-window") ? "open" : "waiting"`);

      const composed = await browser.script(`(() => {
        const to = document.querySelector("#compose-to");
        const subject = document.querySelector("#compose-subject");
        const editor = document.querySelector("#compose-editor");
        if (!(to instanceof HTMLInputElement) || !(subject instanceof HTMLInputElement) || !(editor instanceof HTMLElement)) {
          return "missing";
        }
        to.value = "ada@acme.test";
        subject.value = "Read me back";
        editor.innerText = "Body that must render after send.";
        document.querySelector("#send-button")?.click();
        return "sent";
      })()`);
      assert.equal(composed, "sent");

      await waitFor(browser, "The composer should close after send", `document.querySelector("#compose-window") ? "waiting" : "closed"`);

      // Wait for the post-send render and the SSE-driven refresh to settle.
      await delay(2500);

      const reads = JSON.parse(
        String(
          await browser.script(`JSON.stringify(window.__folderReads || [])`) || "[]"
        )
      ) as Array<{ url: string; status: number }>;

      // The client navigated to the Sent folder after sending.
      const sentReads = reads.filter((read) => read.url.includes("/api/folders/sent") || read.url.includes("/api/folders/Sent"));
      assert.ok(sentReads.length > 0, "the Sent folder should be read after sending");
      for (const read of sentReads) {
        assert.equal(read.status, 200, `read ${read.url} should not fail (was ${read.status})`);
      }
      for (const read of reads) {
        assert.notEqual(read.status, 404, `no folder read may 404: ${read.url}`);
      }

      // The sent message must be stored in the sender's Sent folder.
      const sentMessages = await consoleServer.messageRepository.listMessages("bea@acme.test", "sent");
      assert.ok(
        sentMessages.some((message) => message.subject === "Read me back"),
        "the sent message should be in bea's Sent folder"
      );
    } finally {
      await browser.close();
      await consoleServer.stop();
    }
  });

  it("normalizes a display-cased folder name in state before reading messages", { timeout: 120000 }, async () => {
    const consoleServer = await startWebConsole();
    const browser = await ConsoleBrowser.open();
    try {
      const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", company);
      assert.equal(setup.status, 201);

      await browser.openAddress(`${consoleServer.baseUrl}/`);
      await browser.signIn("ada@acme.test", "correct-horse");
      await browser.followPath("/mailbox");
      await browser.waitUntil("The mailbox should open", (page) => page.mailboxOpen && page.pathName.startsWith("/mailbox"));

      // Simulate the stale state the defect produced: folderName left as the
      // display name "Sent" while the folders API knows it as storage name "sent".
      await browser.script(`(() => {
        const state = window.applicationState;
        if (!state) {
          return "no-state";
        }
        state.folderName = "Sent";
        return "stale";
      })()`);
      const stateSet = await browser.script(`window.applicationState ? "ready" : "missing"`);
      if (stateSet !== "ready") {
        // applicationState is module-scoped; fall back to driving the route the
        // way the router does after the defect: navigate with the display name.
        await browser.followPath("/mailbox/Sent");
      }
      await delay(1200);

      const status = await browser.readStatus("/api/folders/sent/messages");
      assert.equal(status, 200);

      // Re-render the mailbox with the stale display-cased state and assert the
      // client issues its folder read with the resolved storage name.
      const outcome = await browser.script(`(() => {
        const originalFetch = window.fetch.bind(window);
        const seen = [];
        window.fetch = async (...args) => {
          const target = args[0] instanceof Request ? args[0].url : String(args[0]);
          if (target.includes("/api/folders/")) {
            seen.push(target);
          }
          return originalFetch(...args);
        };
        window.__seenFolderReads = seen;
        return "instrumented";
      })()`);
      assert.equal(outcome, "instrumented");
      await browser.followPath("/mailbox");
      await delay(1200);
      const reads = JSON.parse(String(await browser.script(`JSON.stringify(window.__seenFolderReads || [])`) || "[]")) as string[];
      for (const read of reads) {
        assert.equal(read.includes("/api/folders/Sent/"), false, `the client must not address the display-cased folder: ${read}`);
      }
    } finally {
      await browser.close();
      await consoleServer.stop();
    }
  });

  // WS3-01 round-2 regression (probe run A shape): open an INBOX message FIRST,
  // then compose+send. Pre-fix, submitCompose moved the view to Sent without
  // clearing applicationState.messageIdentifier, so renderMailbox reopened the
  // stale INBOX identifier against "sent" and the browser logged a 404.
  it("compose+send while a message is open produces no 404 reads (WS3-01 round 2)", { timeout: 180000 }, async () => {
    const consoleServer = await startWebConsole();
    const browser = await ConsoleBrowser.open();
    try {
      const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", company);
      assert.equal(setup.status, 201);
      const member = await requestJson(
        consoleServer.baseUrl,
        "POST",
        "/api/admin/mailboxes",
        { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
        setup.cookieHeader
      );
      assert.equal(member.status, 201);

      const seeded = await consoleServer.messageRepository.appendMessage("bea@acme.test", "inbox", {
        fromName: "Ada Admin",
        fromAddress: "ada@acme.test",
        toAddresses: ["bea@acme.test"],
        copyAddresses: [],
        subject: "Open me before sending",
        text: "This message gets opened first, then the user composes a reply.",
        html: "",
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

      await browser.openAddress(`${consoleServer.baseUrl}/`);
      await browser.signIn("bea@acme.test", "member-horse");
      await browser.followPath("/mailbox");
      await browser.waitUntil("The mailbox should open", (page) => page.mailboxOpen && page.pathName.startsWith("/mailbox"));

      await waitFor(browser, "The inbox message should be listed", `document.querySelector("[data-message]") ? "listed" : "waiting"`);

      // Instrument fetch BEFORE opening the message so every folder-addressed
      // read (including the post-send reopen) is recorded with its status.
      const instrumented = await browser.script(`(() => {
        window.__folderReads = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
          const target = args[0] instanceof Request ? args[0].url : String(args[0]);
          const response = await originalFetch(...args);
          if (target.includes("/api/folders/")) {
            window.__folderReads.push({ url: target, status: response.status });
          }
          return response;
        };
        return "instrumented";
      })()`);
      assert.equal(instrumented, "instrumented");

      // Open the INBOX message — this is what sets applicationState.messageIdentifier.
      await browser.script(`(() => {
        const button = document.querySelector("[data-message]");
        if (!(button instanceof HTMLButtonElement)) {
          return "missing";
        }
        button.click();
        return "opened";
      })()`);
      await waitFor(browser, "The message should render in the reading pane", `document.querySelector("#reading-pane .message-heading") ? "rendered" : "waiting"`);

      // Compose and send while that message is still open.
      await browser.press("#compose-button");
      await waitFor(browser, "Compose should open", `document.querySelector("#compose-window") ? "open" : "waiting"`);
      const composed = await browser.script(`(() => {
        const to = document.querySelector("#compose-to");
        const subject = document.querySelector("#compose-subject");
        const editor = document.querySelector("#compose-editor");
        if (!(to instanceof HTMLInputElement) || !(subject instanceof HTMLInputElement) || !(editor instanceof HTMLElement)) {
          return "missing";
        }
        to.value = "ada@acme.test";
        subject.value = "Sent while reading";
        editor.innerText = "Body sent while an inbox message was open.";
        document.querySelector("#send-button")?.click();
        return "sent";
      })()`);
      assert.equal(composed, "sent");
      await waitFor(browser, "The composer should close after send", `document.querySelector("#compose-window") ? "waiting" : "closed"`);

      // Let the post-send render and any SSE-driven refresh settle.
      await delay(2500);

      const reads = JSON.parse(
        String(await browser.script(`JSON.stringify(window.__folderReads || [])`) || "[]")
      ) as Array<{ url: string; status: number }>;

      const failed = reads.filter((read) => read.status >= 400);
      assert.equal(
        failed.length,
        0,
        `no folder-addressed read may fail (pre-fix this reopens the stale inbox id against sent): ${JSON.stringify(failed)}`
      );
      assert.ok(
        reads.some((read) => read.url.includes("/api/folders/sent")),
        "the Sent folder should be read after sending"
      );

      const sentMessages = await consoleServer.messageRepository.listMessages("bea@acme.test", "sent");
      assert.ok(
        sentMessages.some((message) => message.subject === "Sent while reading"),
        "the sent message should be in bea's Sent folder"
      );
      assert.equal(
        sentMessages.some((message) => message.identifier === seeded.identifier),
        false,
        "the stale inbox identifier must never be the sent message"
      );
    } finally {
      await browser.close();
      await consoleServer.stop();
    }
  });
});