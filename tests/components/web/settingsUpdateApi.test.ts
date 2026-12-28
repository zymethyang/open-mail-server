import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { requestJson, startWebConsole } from "../../support/webConsole.js";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

describe("admin settings update public hostname handling", () => {
  it("preserves a stored public hostname when the PUT body omits the field, sets it when provided, and rejects invalid values", async () => {
    const consoleServer = await startWebConsole();
    try {
      const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
        organizationName: "Acme",
        domain: "acme.test",
        publicAddress: "203.0.113.10",
        displayName: "Ada Admin",
        address: "ada@acme.test",
        password: "correct-horse"
      });
      assert.equal(setup.status, 201);
      const cookie = setup.cookieHeader;
      const relay = { enabled: false, host: "10.1.2.3", port: 587, username: "", password: "", security: "starttls" };

      const withHostname = await requestJson(
        consoleServer.baseUrl,
        "PUT",
        "/api/admin/settings",
        { publicHostname: "mail.acme.test", relay },
        cookie
      );
      assert.equal(withHostname.status, 200);
      assert.equal(record(withHostname.payload.settings).publicHostname, "mail.acme.test");

      const omitted = await requestJson(consoleServer.baseUrl, "PUT", "/api/admin/settings", { relay }, cookie);
      assert.equal(omitted.status, 200);
      assert.equal(record(omitted.payload.settings).publicHostname, "mail.acme.test");
      const stored = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/settings", undefined, cookie);
      assert.equal(record(stored.payload.settings).publicHostname, "mail.acme.test");

      const provided = await requestJson(
        consoleServer.baseUrl,
        "PUT",
        "/api/admin/settings",
        { publicHostname: "new.acme.test", relay },
        cookie
      );
      assert.equal(provided.status, 200);
      assert.equal(record(provided.payload.settings).publicHostname, "new.acme.test");

      const invalid = await requestJson(
        consoleServer.baseUrl,
        "PUT",
        "/api/admin/settings",
        { publicHostname: "bad host", relay },
        cookie
      );
      assert.equal(invalid.status, 400);
      const afterInvalid = await requestJson(consoleServer.baseUrl, "GET", "/api/admin/settings", undefined, cookie);
      assert.equal(record(afterInvalid.payload.settings).publicHostname, "new.acme.test");
    } finally {
      await consoleServer.stop();
    }
  });
});