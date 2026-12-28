import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { signInAttemptLimit } from "../../../../src/components/signIn/constants/signInLimits.js";
import { decodeBase32, oneTimePassword } from "../../../../src/components/oneTimePassword/utils/oneTimePasswordCode.js";
import { requestJson } from "../../../support/webConsole.js";
import { record } from "./helpers.js";
import { replayStateThroughTest2, type WebApiTestState } from "./setup.js";

describe("web console interface - account management", { concurrency: 1 }, () => {
  let state: WebApiTestState;

  before(async () => {
    state = await replayStateThroughTest2();
  });

  after(async () => {
    await state.consoleServer.stop();
  });

  it("changes passwords, access, and relay settings", async () => {
    const wrongCurrent = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/account/password",
      { currentPassword: "wrong-horse", password: "another-horse" },
      state.administratorCookie
    );
    assert.equal(wrongCurrent.status, 401);
    const previousAdministratorCookie = state.administratorCookie;
    const changed = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/account/password",
      { currentPassword: "correct-horse", password: "another-horse" },
      state.administratorCookie
    );
    assert.equal(changed.status, 200);
    state.administratorCookie = changed.cookieHeader;
    const oldSession = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders", undefined, previousAdministratorCookie);
    assert.equal(oldSession.status, 401);

    const replaced = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes/password",
      { address: "bea@acme.test", password: "changed-horse" },
      state.administratorCookie
    );
    assert.equal(replaced.status, 200);
    const oldMember = await requestJson(state.consoleServer.baseUrl, "GET", "/api/folders", undefined, state.memberCookie);
    assert.equal(oldMember.status, 401);
    const disableSelf = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes/access",
      { address: "ada@acme.test", disabled: true },
      state.administratorCookie
    );
    assert.equal(disableSelf.status, 400);
    const disabled = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes/access",
      { address: "bea@acme.test", disabled: true },
      state.administratorCookie
    );
    assert.equal(record(disabled.payload.account).disabled, true);
    const memberRejected = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "bea@acme.test",
      password: "changed-horse"
    });
    assert.equal(memberRejected.status, 401);
    await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/admin/mailboxes/access",
      { address: "bea@acme.test", disabled: false },
      state.administratorCookie
    );
    const memberAgain = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "bea@acme.test",
      password: "changed-horse"
    });
    state.memberCookie = memberAgain.cookieHeader;

    const settings = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/settings", undefined, state.administratorCookie);
    assert.equal(record(record(settings.payload.settings).relay).passwordSaved, false);
    const invalidRelay = await requestJson(
      state.consoleServer.baseUrl,
      "PUT",
      "/api/admin/settings",
      { publicHostname: "", relay: { enabled: true, host: "", port: 587, username: "", password: "", security: "starttls" } },
      state.administratorCookie
    );
    assert.equal(invalidRelay.status, 400);
    const insecureRelay = await requestJson(
      state.consoleServer.baseUrl,
      "PUT",
      "/api/admin/settings",
      { publicHostname: "", relay: { enabled: false, host: "smtp.example.test", port: 25, username: "", password: "", security: "plain" } },
      state.administratorCookie
    );
    assert.equal(insecureRelay.status, 400);
    const saved = await requestJson(
      state.consoleServer.baseUrl,
      "PUT",
      "/api/admin/settings",
      {
        publicHostname: "mail.acme.test",
        relay: { enabled: false, host: "smtp.example.test", port: 465, username: "ada", password: "relay-secret", security: "tls" }
      },
      state.administratorCookie
    );
    assert.equal(saved.status, 200);
    assert.equal(record(record(saved.payload.settings).relay).port, 465);
    assert.equal(record(record(saved.payload.settings).relay).security, "tls");
    assert.equal(record(record(saved.payload.settings).relay).passwordSaved, true);
    assert.equal(JSON.stringify(saved.payload).includes("relay-secret"), false);
    const memberSettings = await requestJson(state.consoleServer.baseUrl, "GET", "/api/admin/settings", undefined, state.memberCookie);
    assert.equal(memberSettings.status, 403);
  });

  it("sets up an authenticator and blocks repeated failed sign-ins", async () => {
    const started = await requestJson(state.consoleServer.baseUrl, "POST", "/api/account/one-time-password", {}, state.administratorCookie);
    assert.equal(started.status, 200);
    const secret = String(started.payload.secret);
    assert.equal(String(started.payload.image).includes("<svg"), true);
    const wrongCode = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/account/one-time-password/confirm",
      { code: "000000" },
      state.administratorCookie
    );
    assert.equal(wrongCode.status, 401);
    const code = oneTimePassword(decodeBase32(secret));
    const confirmed = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/account/one-time-password/confirm",
      { code },
      state.administratorCookie
    );
    assert.equal(record(confirmed.payload.account).oneTimePasswordEnabled, true);
    const signedOut = await requestJson(state.consoleServer.baseUrl, "DELETE", "/api/session", undefined, state.administratorCookie);
    assert.equal(signedOut.status, 200);
    const pending = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "ada@acme.test",
      password: "another-horse"
    });
    assert.equal(pending.payload.oneTimePasswordRequired, true);
    const rejectedCode = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/session/one-time-password",
      { code: "000000" },
      pending.cookieHeader
    );
    assert.equal(rejectedCode.status, 401);
    const acceptedCode = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/session/one-time-password",
      { code },
      pending.cookieHeader
    );
    assert.equal(acceptedCode.status, 200);
    state.administratorCookie = acceptedCode.cookieHeader;
    const removed = await requestJson(
      state.consoleServer.baseUrl,
      "POST",
      "/api/account/one-time-password/remove",
      { password: "another-horse", code },
      state.administratorCookie
    );
    assert.equal(record(removed.payload.account).oneTimePasswordEnabled, false);

    for (let attempt = 0; attempt < signInAttemptLimit; attempt += 1) {
      const failed = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
        address: "missing@acme.test",
        password: "wrong-horse"
      });
      assert.equal(failed.status, 401);
    }
    const blocked = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
      address: "missing@acme.test",
      password: "wrong-horse"
    });
    assert.equal(blocked.status, 429);
  });
});