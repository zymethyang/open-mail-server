import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createStorageBackup,
  deleteStorageBackup,
  endRestore,
  isRestoreInProgress,
  listStorageBackups,
  parseBackupStamp,
  resolveBackupDirectory,
  restoreStorageBackup,
  tryBeginRestore
} from "../../../src/components/backup/index.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";

describe("backup stamp parsing edge cases", () => {
  it("parses a valid stamp to the correct date", () => {
    const result = parseBackupStamp("2026-11-12T04-50-39-447Z");
    assert.ok(result instanceof Date);
    assert.equal(result.toISOString(), "2026-11-12T04:50:39.447Z");
  });

  it("returns null for empty string", () => {
    assert.equal(parseBackupStamp(""), null);
  });

  it("returns null for partial stamp", () => {
    assert.equal(parseBackupStamp("2026-11-12T04-50-39Z"), null);
  });

  it("returns null for stamp with extra characters", () => {
    assert.equal(parseBackupStamp("2026-11-12T04-50-39-447Z-extra"), null);
  });

  it("returns null for stamp with wrong separators", () => {
    assert.equal(parseBackupStamp("2026-11-12T04:50:39.447Z"), null);
  });

  it("returns null for date-only string", () => {
    assert.equal(parseBackupStamp("2026-11-12"), null);
  });

  it("handles midnight stamp correctly", () => {
    const result = parseBackupStamp("2026-01-01T00-00-00-000Z");
    assert.ok(result instanceof Date);
    assert.equal(result.toISOString(), "2026-01-01T00:00:00.000Z");
  });
});

describe("backup directory resolution edge cases", () => {
  it("rejects empty backup name", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", ""), /Choose a backup/);
  });

  it("rejects null bytes in backup name", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", "2026-01-01T00-00-00-000Z\0evil"), /Choose a backup/);
  });

  it("rejects forward slash in backup name", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", "2026-01-01T00-00-00-000Z/sub"), /Choose a backup/);
  });

  it("rejects backslash in backup name", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", "2026-01-01T00-00-00-000Z\\sub"), /Choose a backup/);
  });

  it("rejects dot-dot traversal", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", ".."), /Choose a backup/);
  });

  it("rejects non-stamp names", () => {
    assert.throws(() => resolveBackupDirectory("/tmp/storage", "my-backup"), /Choose a backup/);
  });
});

describe("restore lock edge cases", () => {
  it("tryBeginRestore prevents concurrent restores", () => {
    endRestore();
    assert.equal(isRestoreInProgress(), false);
    assert.equal(tryBeginRestore(), true);
    assert.equal(tryBeginRestore(), false);
    assert.equal(isRestoreInProgress(), true);
    endRestore();
    assert.equal(isRestoreInProgress(), false);
  });

  it("endRestore is idempotent", () => {
    endRestore();
    endRestore();
    assert.equal(isRestoreInProgress(), false);
  });

  it("tryBeginRestore after endRestore succeeds", () => {
    endRestore();
    tryBeginRestore();
    endRestore();
    assert.equal(tryBeginRestore(), true);
    endRestore();
  });
});

describe("backup file system edge cases", () => {
  it("createStorageBackup skips storage-key and backups directory", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await writeFile(path.join(storageDirectory, "accounts.json"), Buffer.from("{\"accounts\":[]}"));
      await mkdir(path.join(storageDirectory, "backups"), { recursive: true });
      const backupDir = await createStorageBackup(storageDirectory, new Date("2026-11-11T12:00:00.000Z"));
      const entries = await readdir(backupDir);
      assert.ok(!entries.includes("storage-key"));
      assert.ok(!entries.includes("backups"));
      assert.ok(entries.includes("accounts.json"));
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("createStorageBackup preserves nested directory structure", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await mkdir(path.join(storageDirectory, "mailboxes", "user@test", "inbox"), { recursive: true });
      await writeFile(path.join(storageDirectory, "mailboxes", "user@test", "inbox", "index.json"), "[]");
      const backupDir = await createStorageBackup(storageDirectory, new Date("2026-11-11T13:00:00.000Z"));
      const content = await readFile(path.join(backupDir, "mailboxes", "user@test", "inbox", "index.json"), "utf8");
      assert.equal(content, "[]");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("listStorageBackups returns sorted backup names", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await writeFile(path.join(storageDirectory, "data.txt"), "test");
      await createStorageBackup(storageDirectory, new Date("2026-11-11T15:00:00.000Z"));
      await createStorageBackup(storageDirectory, new Date("2026-11-11T12:00:00.000Z"));
      const backups = await listStorageBackups(storageDirectory);
      assert.ok(backups.length >= 2);
      const sorted = [...backups].sort();
      assert.deepEqual(backups, sorted);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("listStorageBackups ignores non-directory entries in backups folder", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await writeFile(path.join(storageDirectory, "data.txt"), "test");
      await mkdir(path.join(storageDirectory, "backups"), { recursive: true });
      await writeFile(path.join(storageDirectory, "backups", "not-a-backup.txt"), "ignore");
      const backups = await listStorageBackups(storageDirectory);
      assert.deepEqual(backups, []);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("restoreStorageBackup removes files not in the backup", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await writeFile(path.join(storageDirectory, "original.txt"), "original");
      const backupDir = await createStorageBackup(storageDirectory, new Date("2026-11-11T14:00:00.000Z"));
      await writeFile(path.join(storageDirectory, "extra.txt"), "extra");
      await restoreStorageBackup(storageDirectory, path.basename(backupDir));
      await assert.rejects(() => readFile(path.join(storageDirectory, "extra.txt")));
      assert.equal(await readFile(path.join(storageDirectory, "original.txt"), "utf8"), "original");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("deleteStorageBackup rejects path traversal attempts", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await assert.rejects(() => deleteStorageBackup(storageDirectory, ".."), /Choose a backup/);
      await assert.rejects(() => deleteStorageBackup(storageDirectory, "not-a-stamp"), /Choose a backup/);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("createStorageBackup with default date uses current time", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      await writeFile(path.join(storageDirectory, "data.txt"), "test");
      const before = new Date();
      const backupDir = await createStorageBackup(storageDirectory);
      const after = new Date();
      const stamp = path.basename(backupDir);
      const parsed = parseBackupStamp(stamp);
      assert.ok(parsed instanceof Date);
      assert.ok(parsed >= before);
      assert.ok(parsed <= after);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});