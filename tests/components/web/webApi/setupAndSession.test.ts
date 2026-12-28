import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { requestJson, startWebConsole, type RunningWebConsole } from "../../../support/webConsole.js";
import { arrayOf, record } from "./helpers.js";

describe("web console interface - setup and session", { concurrency: 1 }, () => {
  let consoleServer: RunningWebConsole;
  let administratorCookie = "";
  let memberCookie = "";

  before(async () => {
    consoleServer = await startWebConsole();
  });

  after(async () => {
    await consoleServer.stop();
  });

  it("serves the console and rejects setup until the company is valid", async () => {
    const home = await fetch(`${consoleServer.baseUrl}/`);
    const html = await home.text();
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("x-frame-options"), "DENY");
    assert.equal(html.includes("Open Mail Server"), true);
    assert.equal(html.includes("styles/base.css"), true);
    const stylesheet = await fetch(`${consoleServer.baseUrl}/styles/base.css`);
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get("content-type") || "", /text\/css/);
    const head = await fetch(`${consoleServer.baseUrl}/`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.text()).length, 0);

    const bootstrap = await requestJson(consoleServer.baseUrl, "GET", "/api/bootstrap");
    assert.equal(bootstrap.status, 200);
    assert.equal(bootstrap.payload.needsSetup, true);
    assert.equal(bootstrap.payload.productName, "Open Mail Server");
    assert.equal(bootstrap.payload.account, null);

    const wrongDomain = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "example.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@example.test",
      password: "correct-horse"
    });
    assert.equal(wrongDomain.status, 400);
    const shortPassword = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "short"
    });
    assert.equal(shortPassword.status, 400);
    assert.equal((await requestJson(consoleServer.baseUrl, "GET", "/api/bootstrap")).payload.needsSetup, true);

    const privateAddress = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "192.168.1.20",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "correct-horse"
    });
    assert.equal(privateAddress.status, 400);
    assert.match(String(privateAddress.payload.error), /public IP address/);
    assert.equal((await requestJson(consoleServer.baseUrl, "GET", "/api/bootstrap")).payload.needsSetup, true);

    const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "correct-horse"
    });
    assert.equal(setup.status, 201);
    assert.equal(record(setup.payload.organization).publicAddress, "203.0.113.10");
    assert.equal(record(setup.payload.organization).administratorAddress, "ada@acme.test");
    assert.equal(JSON.stringify(setup.payload).includes("passwordHash"), false);
    administratorCookie = setup.cookieHeader;
    assert.match(administratorCookie, /^session=/);
    const again = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
      organizationName: "Acme",
      domain: "acme.test",
      publicAddress: "203.0.113.10",
      displayName: "Ada Admin",
      address: "ada@acme.test",
      password: "correct-horse"
    });
    assert.equal(again.status, 409);
  });

  it("requires a session for mailbox routes and an administrator for company routes", async () => {
    const signedIn = await requestJson(consoleServer.baseUrl, "GET", "/api/bootstrap", undefined, administratorCookie);
    assert.equal(record(signedIn.payload.account).address, "ada@acme.test");
    assert.equal(record(signedIn.payload.hosting).domain, "acme.test");
    const records = arrayOf(record(signedIn.payload.hosting).dns).map((item) => record(item));
    const addressRecord = records.find((item) => item.type === "A" || item.type === "AAAA");
    const senderPolicy = records.find((item) => String(item.value).startsWith("v=spf1"));
    const messagePolicy = records.find((item) => String(item.host).startsWith("_dmarc."));
    assert.equal(addressRecord?.value, "203.0.113.10");
    assert.equal(String(senderPolicy?.value).includes("ip4:203.0.113.10"), true);
    assert.equal(messagePolicy?.value, "v=DMARC1; p=none; rua=mailto:ada@acme.test");
    assert.equal(String(record(signedIn.payload.hosting).zoneFile).includes("network card"), false);
    const anonymous = await requestJson(consoleServer.baseUrl, "GET", "/api/folders");
    assert.equal(anonymous.status, 401);
    const folders = await requestJson(consoleServer.baseUrl, "GET", "/api/folders", undefined, administratorCookie);
    assert.equal(folders.status, 200);
    const names = arrayOf(folders.payload.folders).map((folder) => String(record(folder).storageName));
    assert.deepEqual(names, ["inbox", "sent", "drafts", "trash", "junk"]);

    const created = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
      administratorCookie
    );
    assert.equal(created.status, 201);
    const invalidMailbox = await requestJson(
      consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes",
      { address: "bea@example.test", displayName: "Bea", password: "member-horse" },
      administratorCookie
    );
    assert.equal(invalidMailbox.status, 400);
    const memberSignIn = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
      address: "bea@acme.test",
      password: "member-horse"
    });
    assert.equal(memberSignIn.status, 200);
    memberCookie = memberSignIn.cookieHeader;
    const forbidden = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/mailboxes", undefined, memberCookie);
    assert.equal(forbidden.status, 403);
    const mailboxes = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/mailboxes", undefined, administratorCookie);
    assert.equal(arrayOf(mailboxes.payload.mailboxes).length, 2);

    const wrongPassword = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
      address: "ada@acme.test",
      password: "wrong-horse"
    });
    assert.equal(wrongPassword.status, 401);
    const signedOut = await requestJson(consoleServer.baseUrl, "DELETE", "/api/session", undefined, administratorCookie);
    assert.equal(signedOut.status, 200);
    assert.equal(signedOut.payload.signedOut, true);
    const afterSignOut = await requestJson(consoleServer.baseUrl, "GET", "/api/folders", undefined, administratorCookie);
    assert.equal(afterSignOut.status, 401);
    const restored = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
      address: "ada@acme.test",
      password: "correct-horse"
    });
    administratorCookie = restored.cookieHeader;
    assert.equal(restored.status, 200);
  });
});