import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { parseBackupStamp } from "../../../src/components/backup/index.js";

const settingsClientPath = path.join(process.cwd(), "src/web/client/components/settings/index.ts");
const backupSectionPath = path.join(process.cwd(), "src/web/client/components/settings/backupSection.ts");
const baseStylesPath = path.join(process.cwd(), "src/web/styles/base.css");

describe("backup presentation", () => {
  it("turns UTC backup folder stamps into human-readable local times", () => {
    const stamp = "2026-11-12T04-50-39-447Z";
    const createdAt = parseBackupStamp(stamp);
    assert.ok(createdAt);
    const label = createdAt.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    assert.notEqual(label, stamp);
    assert.equal(label.includes("T04-50"), false);
    assert.equal(/^\d{4}-\d{2}-\d{2}T/.test(label), false);
    assert.match(label, /\d/);
  });

  it("keeps the approved Backup card copy and omits manual restart instructions", async () => {
    const source = await readFile(settingsClientPath, "utf8");
    const backupSource = await readFile(backupSectionPath, "utf8");
    const combined = source + backupSource;
    assert.equal(
      backupSource.includes('id="backup-storage-key-notice">Keep the storage key secret. Backups do not include it.'),
      true
    );
    assert.equal(
      backupSource.includes(
        "Restore replaces the mail store. The live storage key stays in place. The server restarts briefly to finish."
      ),
      true
    );
    assert.equal(
      backupSource.includes(
        "This replaces the mail store. The live storage key stays in place. The server restarts briefly; the console reconnects when it is ready."
      ),
      true
    );
    assert.equal(backupSource.includes("<h2>Creating backup</h2><p>Copying the mail store.</p>"), true);
    assert.equal(backupSource.includes("<h2>Restoring…</h2><p>Replacing the mail store.</p>"), true);
    assert.equal(backupSource.includes("<h2>Reconnecting…</h2><p>Waiting for the server to come back.</p>"), true);
    assert.equal(
      backupSource.includes(
        "<h2>Backup restored</h2><p>The mail store is in place again. The live storage key was left unchanged.</p>"
      ),
      true
    );
    assert.equal(combined.includes("mail store and storage key"), false);
    assert.equal(combined.includes("Restart the server afterward"), false);
    assert.equal(/restart the server manually/i.test(combined), false);
    assert.equal(/you must restart/i.test(combined), false);
    assert.equal(backupSource.includes("toLocaleString([], { dateStyle: \"medium\", timeStyle: \"short\" })"), true);
    assert.equal(backupSource.includes('value="${escapeHtml(name)}"'), true);
    assert.equal(backupSource.includes("presentBackupName(name)"), true);
    assert.equal(backupSource.includes("presentBackupName(payload.backupName)"), true);
    assert.equal(backupSource.includes('id="delete-backup"'), true);
    assert.equal(backupSource.includes('id="restore-backup" class="caution-button"'), true);
    assert.equal(backupSource.includes('id="backup-restore-confirm" class="caution-button"'), true);
    assert.equal(backupSource.includes('id="delete-backup" class="danger-button"'), true);
    assert.equal(backupSource.includes('id="backup-delete-confirm" class="danger-button"'), true);
    assert.equal(backupSource.includes('id="create-backup" class="quiet-button"'), true);
    assert.equal(backupSource.includes('id="backup-delete-cancel" class="quiet-button"'), true);
    assert.equal(backupSource.includes('id="backup-restore-cancel" class="quiet-button"'), true);
    assert.equal(backupSource.includes('id="restore-backup" class="danger-button"'), false);
    assert.equal(backupSource.includes('id="backup-restore-confirm" class="danger-button"'), false);
    assert.equal(backupSource.includes('id="backup-delete-dialog"'), true);
    assert.equal(backupSource.includes("Delete this backup?"), true);
    assert.equal(
      backupSource.includes("This permanently removes the selected server backup. The live mail store is not changed."),
      true
    );
    assert.equal(backupSource.includes("<h2>Deleting backup</h2><p>Removing the selected server backup.</p>"), true);
    assert.equal(backupSource.includes("<h2>Backup deleted</h2>"), true);
    assert.equal(backupSource.includes("method: \"DELETE\""), true);
    assert.equal(backupSource.includes("finishRestoreReconnect"), true);
    assert.equal(backupSource.includes("waitUntilServerReachable"), true);
  });

  it("defines caution button tokens and shared disabled styling", async () => {
    const styles = await readFile(baseStylesPath, "utf8");
    assert.equal(styles.includes("--color-caution: #595959;"), true);
    assert.equal(styles.includes("--color-caution-surface: #ffffff;"), true);
    assert.equal(styles.includes(".caution-button"), true);
    assert.equal(styles.includes(".caution-button:disabled"), true);
    assert.equal(styles.includes("background: var(--color-caution-surface);"), true);
    assert.equal(styles.includes("color: var(--color-caution);"), true);
    assert.equal(styles.includes("border-color: var(--color-caution);"), true);
    assert.equal(styles.includes("--color-accent:"), false);
  });
});
