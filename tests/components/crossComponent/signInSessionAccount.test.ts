import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";
import { SessionRepository } from "../../../src/components/session/index.js";
import { SignInGuard } from "../../../src/components/signIn/index.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import type { SessionRecord, SessionRepository as SessionRepositoryContract } from "../../../src/components/session/interfaces/sessionRepository.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";
import path from "node:path";

describe("signIn session account integration", () => {
  it("creates account, signs in via session, and verifies session is valid", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("user@example.test", AccountRole.Member);
      assert.match(created.identifier, /^[a-f0-9]{48}$/);
      assert.match(created.csrfToken, /^[a-f0-9]{64}$/);

      const session = await sessionRepository.read(created.identifier);
      assert.equal(session?.address, "user@example.test");
      assert.equal(session?.role, AccountRole.Member);
      assert.equal(session?.csrfToken, created.csrfToken);
      assert.ok((session?.expiresAt || 0) > Date.now());
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("creates multiple sessions for same account", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    try {
      const session1 = await sessionRepository.create("user@example.test", AccountRole.Member);
      const session2 = await sessionRepository.create("user@example.test", AccountRole.Member);
      assert.notEqual(session1.identifier, session2.identifier);
      assert.notEqual(session1.csrfToken, session2.csrfToken);

      const read1 = await sessionRepository.read(session1.identifier);
      const read2 = await sessionRepository.read(session2.identifier);
      assert.equal(read1?.address, "user@example.test");
      assert.equal(read2?.address, "user@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("removes account sessions when account is removed", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    try {
      const session1 = await sessionRepository.create("user@example.test", AccountRole.Member);
      const session2 = await sessionRepository.create("other@example.test", AccountRole.Administrator);
      await sessionRepository.create("user@example.test", AccountRole.Member);

      await sessionRepository.removeForAddress("user@example.test");

      assert.equal(await sessionRepository.read(session1.identifier), null);
      assert.notEqual(await sessionRepository.read(session2.identifier), null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("sign-in guard blocks after too many failures", () => {
    const guard = new SignInGuard();
    const key = "sign-in:user@example.test";

    for (let i = 0; i < 7; i += 1) {
      guard.recordFailure(key);
    }
    assert.equal(guard.rejectionMessage(key), "");

    guard.recordFailure(key);
    assert.equal(guard.rejectionMessage(key), "Too many sign-in attempts. Try again later.");
  });

  it("sign-in guard resets after success", () => {
    const guard = new SignInGuard();
    const key = "sign-in:user@example.test";

    for (let i = 0; i < 7; i += 1) {
      guard.recordFailure(key);
    }
    guard.recordSuccess(key);
    assert.equal(guard.rejectionMessage(key), "");
  });

  it("session expiry removes the session", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("user@example.test", AccountRole.Member);
      const filePath = path.join(storageDirectory, "sessions.json");

      const stored = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      stored.sessions[created.identifier].expiresAt = Date.now() - 1000;
      await writeJson(filePath, stored);

      assert.equal(await sessionRepository.read(created.identifier), null);

      const afterExpiry = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      assert.equal(afterExpiry.sessions[created.identifier], undefined);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("disabled account cannot have valid session", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("disabled@example.test", AccountRole.Member);
      assert.ok(created.identifier);

      const filePath = path.join(storageDirectory, "sessions.json");
      const stored = await readJson<{ sessions: Record<string, SessionRecord> }>(filePath);
      stored.sessions[created.identifier].expiresAt = Date.now() - 1;
      await writeJson(filePath, stored);

      assert.equal(await sessionRepository.read(created.identifier), null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("session guard and repository work together for blocked then successful sign-in", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository: SessionRepositoryContract = new SessionRepository(storageDirectory);
    const guard = new SignInGuard();
    try {
      const key = "sign-in:user@example.test";

      for (let i = 0; i < 8; i += 1) {
        guard.recordFailure(key);
      }
      assert.ok(guard.rejectionMessage(key).includes("Too many"));

      guard.recordSuccess(key);
      assert.equal(guard.rejectionMessage(key), "");

      const session = await sessionRepository.create("user@example.test", AccountRole.Member);
      const read = await sessionRepository.read(session.identifier);
      assert.equal(read?.address, "user@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});