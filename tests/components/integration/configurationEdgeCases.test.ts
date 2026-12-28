import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";
import { AccountRepository } from "../../../src/components/account/index.js";
import { SessionRepository } from "../../../src/components/session/index.js";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";

describe("configuration edge cases", () => {
  it("handles corrupted state file with empty content gracefully", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const filePath = path.join(storageDirectory, "sessions.json");
      await fs.writeFile(filePath, "", "utf8");

      const sessionRepository = new SessionRepository(storageDirectory);
      const result = await sessionRepository.read("nonexistent");
      assert.equal(result, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles corrupted state file with malformed JSON gracefully", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const filePath = path.join(storageDirectory, "accounts.json");
      await fs.writeFile(filePath, "{ this is not valid json }", "utf8");

      const accountRepository = new AccountRepository(storageDirectory);
      await assert.rejects(
        async () => accountRepository.listAccounts(),
        (error: Error) => {
          assert.ok(error.message.includes("JSON") || error instanceof SyntaxError || error.message.length > 0);
          return true;
        }
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles state file with missing fields gracefully", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const filePath = path.join(storageDirectory, "sessions.json");
      await fs.writeFile(filePath, JSON.stringify({ sessions: {} }), "utf8");

      const sessionRepository = new SessionRepository(storageDirectory);
      const created = await sessionRepository.create("test@example.test", AccountRole.Member);
      assert.match(created.identifier, /^[a-f0-9]{48}$/);

      const read = await sessionRepository.read(created.identifier);
      assert.equal(read?.address, "test@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles state file with extra unexpected fields gracefully", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const sessionRepository = new SessionRepository(storageDirectory);
      const created = await sessionRepository.create("extra@example.test", AccountRole.Member);

      const filePath = path.join(storageDirectory, "sessions.json");
      const stored = await readJson<{ sessions: Record<string, any> }>(filePath);
      stored.sessions[created.identifier].unexpectedField = "should be ignored";
      stored.sessions[created.identifier].anotherField = 12345;
      await writeJson(filePath, stored);

      const read = await sessionRepository.read(created.identifier);
      assert.equal(read?.address, "extra@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles missing storage directory gracefully", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const nonExistentPath = path.join(storageDirectory, "nonexistent", "subdir");
      const sessionRepository = new SessionRepository(nonExistentPath);
      const result = await sessionRepository.read("nonexistent");
      assert.equal(result, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles account repository with empty accounts array", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const filePath = path.join(storageDirectory, "accounts.json");
      await fs.writeFile(filePath, JSON.stringify({ accounts: [] }), "utf8");

      const accountRepository = new AccountRepository(storageDirectory);
      const accounts = await accountRepository.listAccounts();
      assert.deepEqual(accounts, []);

      const hasAccounts = await accountRepository.hasAccounts();
      assert.equal(hasAccounts, false);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles session repository with null sessions value", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const filePath = path.join(storageDirectory, "sessions.json");
      await fs.writeFile(filePath, JSON.stringify({ sessions: null }), "utf8");

      const sessionRepository = new SessionRepository(storageDirectory);
      const result = await sessionRepository.read("anything");
      assert.equal(result, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles concurrent read/write operations on state files", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const promises: Promise<any>[] = [];
      for (let i = 0; i < 5; i += 1) {
        promises.push(sessionRepository.create(`user${i}@example.test`, AccountRole.Member));
      }
      const results = await Promise.all(promises);
      assert.equal(results.length, 5);

      const identifiers = results.map((r) => r.identifier);
      const uniqueIdentifiers = new Set(identifiers);
      assert.equal(uniqueIdentifiers.size, 5);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles state file recovery from transaction backup", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const sessionRepository = new SessionRepository(storageDirectory);
      const created = await sessionRepository.create("backup@example.test", AccountRole.Member);

      const filePath = path.join(storageDirectory, "sessions.json");
      const backupPath = `${filePath}.backup`;
      const tempPath = `${filePath}.temporary`;

      await fs.writeFile(backupPath, JSON.stringify({ sessions: {} }), "utf8");
      await fs.writeFile(tempPath, JSON.stringify({ sessions: {} }), "utf8");

      const read = await sessionRepository.read(created.identifier);
      assert.equal(read?.address, "backup@example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles account creation with very long display name", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      const longName = "a".repeat(1000);
      const result = await accountRepository.createAccount({
        address: "longname@example.test",
        displayName: longName,
        password: "longpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });
      assert.ok(result.address === "longname@example.test");
      assert.ok(result.displayName.length <= 200);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles account creation with special characters in display name", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      const result = await accountRepository.createAccount({
        address: "special@example.test",
        displayName: "  <script>alert('xss')</script>  ",
        password: "specialpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });
      assert.ok(result.displayName.length > 0);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles session with expired timestamp in state file", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const created = await sessionRepository.create("expired@example.test", AccountRole.Member);

      const filePath = path.join(storageDirectory, "sessions.json");
      const stored = await readJson<{ sessions: Record<string, any> }>(filePath);
      stored.sessions[created.identifier].expiresAt = Date.now() - 86400000;
      await writeJson(filePath, stored);

      const read = await sessionRepository.read(created.identifier);
      assert.equal(read, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles session with invalid identifier format", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      const invalidIdentifiers = [
        "",
        "not-a-valid-identifier",
        "000000000000000000000000000000000000000000000000",
        "GHIJKLMN",
        "12345"
      ];
      for (const identifier of invalidIdentifiers) {
        const result = await sessionRepository.read(identifier);
        assert.equal(result, null);
      }
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles account repository with corrupted password hash", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "corrupt@example.test",
        displayName: "Corrupt",
        password: "corruptpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const filePath = path.join(storageDirectory, "accounts.json");
      const stored = await readJson<{ accounts: any[] }>(filePath);
      stored.accounts[0].passwordHash = "not-valid-hex";
      await writeJson(filePath, stored);

      const result = await accountRepository.verifyCredentials("corrupt@example.test", "corruptpassword1");
      assert.equal(result, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles account repository with missing password salt", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "nosalt@example.test",
        displayName: "No Salt",
        password: "nosaltpassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const filePath = path.join(storageDirectory, "accounts.json");
      const stored = await readJson<{ accounts: any[] }>(filePath);
      delete stored.accounts[0].passwordSalt;
      await writeJson(filePath, stored);

      const result = await accountRepository.verifyCredentials("nosalt@example.test", "nosaltpassword1");
      assert.equal(result, null);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("handles multiple state files with different structures", async () => {
    const storageDirectory = await createTemporaryStorage();
    const accountRepository = new AccountRepository(storageDirectory);
    const sessionRepository = new SessionRepository(storageDirectory);
    try {
      await accountRepository.createAccount({
        address: "multi@example.test",
        displayName: "Multi",
        password: "multipassword1",
        role: AccountRole.Member,
        domain: "example.test"
      });

      const session = await sessionRepository.create("multi@example.test", AccountRole.Member);

      const accounts = await accountRepository.listAccounts();
      const sessions = await readJson<{ sessions: Record<string, any> }>(path.join(storageDirectory, "sessions.json"));

      assert.equal(accounts.length, 1);
      assert.ok(sessions.sessions[session.identifier]);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});