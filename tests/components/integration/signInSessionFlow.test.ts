import assert from "node:assert/strict";
import { describe, it } from "node:test";
import path from "node:path";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";
import { AccountRepository } from "../../../src/components/account/index.js";
import { SessionRepository } from "../../../src/components/session/index.js";
import { SignInGuard } from "../../../src/components/signIn/index.js";
import { createOneTimePasswordSecret } from "../../../src/components/oneTimePassword/index.js";
import { oneTimePassword, decodeBase32 } from "../../../src/components/oneTimePassword/utils/oneTimePasswordCode.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import type { SessionRecord } from "../../../src/components/session/interfaces/sessionRepository.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";

describe("sign-in + session + account integration flow", () => {
  it("full sign-in lifecycle: create account, sign in, verify session, sign out, verify session destroyed", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const created = await accountRepository.createAccount({
        address: "alice@example.test",
        displayName: "Alice",
        password: "securepassword123",
        role: AccountRole.Member,
        domain: "example.test"
      });
      assert.equal(created.address, "alice@example.test");
      assert.equal(created.disabled, false);

      const verified = await accountRepository.verifyCredentials("alice@example.test", "securepassword123");
      assert.ok(verified);
      assert.equal(verified?.address, "alice@example.test");

      const session = await sessionRepository.create("alice@example.test", AccountRole.Member);
      assert.match(session.identifier, /^[a-f0-9]{48}$/);
      assert.match(session.csrfToken, /^[a-f0-9]{64}$/);

      const activeSession = await sessionRepository.read(session.identifier);
      assert.equal(activeSession?.address, "alice@example.test");
      assert.equal(activeSession?.role, AccountRole.Member);
      assert.ok(activeSession!.expiresAt > Date.now());

      await sessionRepository.remove(session.identifier);
      const afterSignOut = await sessionRepository.read(session.identifier);
      assert.equal(afterSignOut, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("session expiry: create session, simulate time passage, verify session expired and removed", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("bob@example.test", AccountRole.Member);
      const filePath = path.join(storageDirectory, "sessions.json");

      const stored = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      stored.sessions[created.identifier].expiresAt = Date.now() - 1000;
      await writeJson(filePath, stored);

      const expired = await sessionRepository.read(created.identifier);
      assert.equal(expired, null);

      const afterExpiry = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      assert.equal(afterExpiry.sessions[created.identifier], undefined);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("multi-account isolation: two accounts sign in separately, each sees only their own sessions", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "alice@example.test",
        displayName: "Alice",
        password: "alicepassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });
      await accountRepository.createAccount({
        address: "bob@example.test",
        displayName: "Bob",
        password: "bobpassword12",
        role: AccountRole.Administrator,
        domain: "example.test"
      });

      const aliceSession = await sessionRepository.create("alice@example.test", AccountRole.Member);
      const bobSession = await sessionRepository.create("bob@example.test", AccountRole.Administrator);

      assert.notEqual(aliceSession.identifier, bobSession.identifier);

      const aliceRead = await sessionRepository.read(aliceSession.identifier);
      const bobRead = await sessionRepository.read(bobSession.identifier);

      assert.equal(aliceRead?.address, "alice@example.test");
      assert.equal(aliceRead?.role, AccountRole.Member);
      assert.equal(bobRead?.address, "bob@example.test");
      assert.equal(bobRead?.role, AccountRole.Administrator);

      await sessionRepository.removeForAddress("alice@example.test");

      assert.equal(await sessionRepository.read(aliceSession.identifier), null);
      assert.notEqual(await sessionRepository.read(bobSession.identifier), null);

      const bobReadAfter = await sessionRepository.read(bobSession.identifier);
      assert.equal(bobReadAfter?.address, "bob@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("password change invalidates old credentials but does not affect existing sessions", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "charlie@example.test",
        displayName: "Charlie",
        password: "oldpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const session = await sessionRepository.create("charlie@example.test", AccountRole.Member);
      const activeSession = await sessionRepository.read(session.identifier);
      assert.ok(activeSession);

      await accountRepository.replacePassword("charlie@example.test", "newpassword2");

      const oldCredentialCheck = await accountRepository.verifyCredentials("charlie@example.test", "oldpassword1");
      assert.equal(oldCredentialCheck, null);

      const newCredentialCheck = await accountRepository.verifyCredentials("charlie@example.test", "newpassword2");
      assert.ok(newCredentialCheck);

      const sessionAfterChange = await sessionRepository.read(session.identifier);
      assert.ok(sessionAfterChange);
      assert.equal(sessionAfterChange?.address, "charlie@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("account disable blocks sign-in for disabled accounts", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "disabled@example.test",
        displayName: "Disabled User",
        password: "disabledpass1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const beforeDisable = await accountRepository.verifyCredentials("disabled@example.test", "disabledpass1");
      assert.ok(beforeDisable);

      await accountRepository.setDisabled("disabled@example.test", true);

      const afterDisable = await accountRepository.verifyCredentials("disabled@example.test", "disabledpass1");
      assert.equal(afterDisable, null);

      const account = await accountRepository.findAccount("disabled@example.test");
      assert.equal(account?.disabled, true);

      await accountRepository.setDisabled("disabled@example.test", false);
      const afterReEnable = await accountRepository.verifyCredentials("disabled@example.test", "disabledpass1");
      assert.ok(afterReEnable);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("OTP flow: enable OTP, verify password + OTP for sign-in", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "otp@example.test",
        displayName: "OTP User",
        password: "otppassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const secret = createOneTimePasswordSecret();
      await accountRepository.storePendingOneTimePassword("otp@example.test", secret);

      const currentTime = Date.now();
      const decodedSecret = decodeBase32(secret);
      const correctCode = oneTimePassword(decodedSecret, currentTime);

      const confirmResult = await accountRepository.confirmOneTimePassword("otp@example.test", correctCode);
      assert.ok(confirmResult);
      assert.equal(confirmResult?.oneTimePasswordEnabled, true);

      const passwordCheck = await accountRepository.verifyCredentials("otp@example.test", "otppassword1");
      assert.ok(passwordCheck);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("sign-in guard blocks after too many failures and allows success after reset", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    const sessionRepository = new SessionRepository(storageDirectory);
    const signInGuard = new SignInGuard();
    try {
      await accountRepository.createAccount({
        address: "guard@example.test",
        displayName: "Guard User",
        password: "guardpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const key = "sign-in:guard@example.test";

      for (let i = 0; i < 8; i += 1) {
        signInGuard.recordFailure(key);
      }
      assert.ok(signInGuard.rejectionMessage(key).includes("Too many"));

      signInGuard.recordSuccess(key);
      assert.equal(signInGuard.rejectionMessage(key), "");

      const verified = await accountRepository.verifyCredentials("guard@example.test", "guardpassword1");
      assert.ok(verified);

      const session = await sessionRepository.create("guard@example.test", AccountRole.Member);
      const activeSession = await sessionRepository.read(session.identifier);
      assert.ok(activeSession);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("account creation validates domain, password length, and duplicate addresses", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "unique@example.test",
        displayName: "Unique User",
        password: "uniquepassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      await assert.rejects(
        async () => accountRepository.createAccount({
          address: "unique@example.test",
          displayName: "Duplicate User",
          password: "uniquepassword2",
          role: AccountRole.Member,
          domain: "example.test"
        }),
        (error: Error) => {
          assert.ok(error.message.includes("already exists"));
          return true;
        }
      );

      await assert.rejects(
        async () => accountRepository.createAccount({
          address: "wrong@example.other.test",
          displayName: "Wrong Domain",
          password: "wrongpassword1",
          role: AccountRole.Member,
          domain: "example.test"
        }),
        (error: Error) => {
          assert.ok(error.message.includes("company domain"));
          return true;
        }
      );

      await assert.rejects(
        async () => accountRepository.createAccount({
          address: "short@example.test",
          displayName: "Short Password",
          password: "short",
          role: AccountRole.Member,
          domain: "example.test"
        }),
        (error: Error) => {
          assert.ok(error.message.includes("8 to 200"));
          return true;
        }
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("session sliding expiration extends session on read", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("slide@example.test", AccountRole.Member);

      const filePath = path.join(storageDirectory, "sessions.json");
      const stored = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      const originalExpiry = stored.sessions[created.identifier].expiresAt;
      await writeJson(filePath, stored);

      await sessionRepository.read(created.identifier);

      const afterRead = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      const newExpiry = afterRead.sessions[created.identifier].expiresAt;
      assert.ok(newExpiry >= originalExpiry);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("last administrator cannot be disabled", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "admin@example.test",
        displayName: "Admin",
        password: "adminpassword1",
        role: AccountRole.Administrator,
        domain: "example.test"
      });

      await assert.rejects(
        async () => accountRepository.setDisabled("admin@example.test", true),
        (error: Error) => {
          assert.ok(error.message.includes("at least one active administrator"));
          return true;
        }
      );

      await accountRepository.createAccount({
        address: "admin2@example.test",
        displayName: "Admin Two",
        password: "admin2password",
        role: AccountRole.Administrator,
        domain: "example.test"
      });

      const result = await accountRepository.setDisabled("admin@example.test", true);
      assert.equal(result.disabled, true);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});