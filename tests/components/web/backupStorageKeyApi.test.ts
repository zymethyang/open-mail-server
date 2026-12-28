import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { requestJson, startWebConsole } from "../../support/webConsole.js";

const STORAGE_KEY_ENDPOINT = "/api/admin/backup/storage-key";

async function signInAdministrator(baseUrl: string): Promise<string> {
  const setup = await requestJson(baseUrl, "POST", "/api/setup", {
    organizationName: "Acme",
    domain: "acme.test",
    publicAddress: "203.0.113.10",
    displayName: "Ada Admin",
    address: "ada@acme.test",
    password: "correct-horse"
  });
  assert.equal(setup.status, 201);
  return setup.cookieHeader;
}

describe("backup storage key download api", () => {
  it("serves the exact storage key bytes to an administrator with attachment headers", async () => {
    const consoleServer = await startWebConsole();
    try {
      const cookie = await signInAdministrator(consoleServer.baseUrl);
      const fixtureKey = Buffer.alloc(32, 7);
      await writeFile(path.join(consoleServer.storageDirectory, "storage-key"), fixtureKey);

      const response = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixtureKey);
      assert.equal(response.headers.get("content-type"), "application/octet-stream");
      assert.equal(response.headers.get("content-length"), "32");
      assert.equal(response.headers.get("content-disposition"), 'attachment; filename="storage-key"');
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    } finally {
      await consoleServer.stop();
    }
  });

  it("rejects anonymous and member downloads", async () => {
    const consoleServer = await startWebConsole();
    try {
      const administratorCookie = await signInAdministrator(consoleServer.baseUrl);
      await writeFile(path.join(consoleServer.storageDirectory, "storage-key"), Buffer.alloc(32, 9));
      const member = await requestJson(
        consoleServer.baseUrl,
        "POST",
        "/api/admin/mailboxes",
        { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
        administratorCookie
      );
      assert.equal(member.status, 201);
      const memberSession = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
        address: "bea@acme.test",
        password: "member-horse"
      });
      assert.equal(memberSession.status, 200);

      const anonymous = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`);
      assert.equal(anonymous.status, 401);

      const memberResponse = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: memberSession.cookieHeader }
      });
      assert.equal(memberResponse.status, 403);
      assert.equal((await memberResponse.json()).error, "Administrator access is required");
    } finally {
      await consoleServer.stop();
    }
  });

  it("does not serve non-GET methods", async () => {
    const consoleServer = await startWebConsole();
    try {
      const cookie = await signInAdministrator(consoleServer.baseUrl);
      await writeFile(path.join(consoleServer.storageDirectory, "storage-key"), Buffer.alloc(32, 11));

      const posted = await requestJson(consoleServer.baseUrl, "POST", STORAGE_KEY_ENDPOINT, {}, cookie);
      assert.equal(posted.status, 404);
      assert.equal(posted.payload.error, "Not found");

      const deleted = await requestJson(consoleServer.baseUrl, "DELETE", STORAGE_KEY_ENDPOINT, {}, cookie);
      assert.equal(deleted.status, 404);

      const head = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        method: "HEAD",
        headers: { Cookie: cookie }
      });
      assert.equal(head.status, 404);
    } finally {
      await consoleServer.stop();
    }
  });

  it("returns a safe not-found error when the key file is missing", async () => {
    const consoleServer = await startWebConsole();
    try {
      const cookie = await signInAdministrator(consoleServer.baseUrl);
      const keyFilePath = path.join(consoleServer.storageDirectory, "storage-key");
      await rm(keyFilePath, { force: true });
      const response = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(response.status, 404);
      const body = await response.text();
      assert.equal(body.includes(consoleServer.storageDirectory), false);
      assert.equal(body.includes("storage-key"), false);
      assert.equal(recordJson(body).error, "The storage key is not available");
    } finally {
      await consoleServer.stop();
    }
  });

  it("records a key-free audit entry on a successful download and no entry on not-found paths", async () => {
    const consoleServer = await startWebConsole();
    try {
      const cookie = await signInAdministrator(consoleServer.baseUrl);
      const keyFilePath = path.join(consoleServer.storageDirectory, "storage-key");
      const fixtureKey = Buffer.alloc(32, 13);
      await writeFile(keyFilePath, fixtureKey);

      const missing = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(missing.status, 200);
      await missing.arrayBuffer();
      const successEvents = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/activity", undefined, cookie);
      assert.equal(successEvents.status, 200);
      const downloadEventsAfterSuccess = eventsForDetail(successEvents.payload.events, "storage key downloaded");
      assert.equal(downloadEventsAfterSuccess.length, 1);
      const successEntry = record(downloadEventsAfterSuccess[0]);
      assert.equal(successEntry.mailboxAddress, "ada@acme.test");
      assert.equal(successEntry.senderAddress, "");
      assert.equal(successEntry.result, "accepted");
      assert.equal(successEntry.byteCount, 0);
      const successAuditText = JSON.stringify(successEvents.payload);
      assert.equal(successAuditText.includes(fixtureKey.toString("hex")), false);
      assert.equal(successAuditText.includes(fixtureKey.toString("base64")), false);

      await rm(keyFilePath, { force: true });
      const notFound = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(notFound.status, 404);

      const wrongLength = Buffer.alloc(31, 5);
      await writeFile(keyFilePath, wrongLength);
      const malformed = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(malformed.status, 404);

      const finalEvents = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/activity", undefined, cookie);
      assert.equal(finalEvents.status, 200);
      const downloadEvents = eventsForDetail(finalEvents.payload.events, "storage key downloaded");
      assert.equal(downloadEvents.length, 1);
    } finally {
      await consoleServer.stop();
    }
  });

  it("rejects a wrong-length key file with the same safe not-found error", async () => {
    const consoleServer = await startWebConsole();
    try {
      const cookie = await signInAdministrator(consoleServer.baseUrl);
      const keyFilePath = path.join(consoleServer.storageDirectory, "storage-key");
      await writeFile(keyFilePath, Buffer.alloc(31, 4));

      const response = await fetch(`${consoleServer.baseUrl}${STORAGE_KEY_ENDPOINT}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(response.status, 404);
      const body = await response.text();
      assert.equal(body.includes(consoleServer.storageDirectory), false);
      assert.equal(body.includes("storage-key"), false);
      assert.equal(body.includes("31"), false);
      assert.equal(recordJson(body).error, "The storage key is not available");
    } finally {
      await consoleServer.stop();
    }
  });
});

function recordJson(body: string): Record<string, unknown> {
  const parsed = JSON.parse(body) as unknown;
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function eventsForDetail(events: unknown, detail: string): unknown[] {
  if (!Array.isArray(events)) {
    return [];
  }
  return events.filter((event) => record(event).detail === detail);
}