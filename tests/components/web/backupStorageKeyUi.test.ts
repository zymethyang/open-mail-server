import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

const backupSectionPath = path.join(process.cwd(), "src/web/client/components/settings/backupSection.ts");

describe("backup storage key download UI", () => {
  it("renders the download trigger inside the backup form actions row", async () => {
    const source = await readFile(backupSectionPath, "utf8");
    assert.equal(
      source.includes(
        '<div class="form-actions"><button id="create-backup" class="quiet-button" type="button">Create backup</button><button id="download-storage-key" class="quiet-button" type="button">Download secret key</button></div>'
      ),
      true
    );
  });

  it("renders the confirmation dialog between the restore and delete dialogs with the exact copy", async () => {
    const source = await readFile(backupSectionPath, "utf8");
    assert.equal(source.includes('<dialog id="backup-storage-key-dialog" class="modal" aria-labelledby="backup-storage-key-dialog-title">'), true);
    assert.equal(source.includes('<h2 id="backup-storage-key-dialog-title">Download the secret key?</h2>'), true);
    assert.equal(
      source.includes(
        "<p>This key decrypts all of your stored mail. Anyone with the file can read every message. Keep it secret and store it somewhere safe.</p>"
      ),
      true
    );
    assert.equal(
      source.includes('<button id="backup-storage-key-cancel" class="quiet-button" type="button">Cancel</button>'),
      true
    );
    assert.equal(
      source.includes('<button id="backup-storage-key-confirm" class="caution-button" type="button">Download key</button>'),
      true
    );
    const restoreDialogIndex = source.indexOf('id="backup-restore-dialog"');
    const storageKeyDialogIndex = source.indexOf('id="backup-storage-key-dialog"');
    const deleteDialogIndex = source.indexOf('id="backup-delete-dialog"');
    assert.ok(restoreDialogIndex > 0);
    assert.ok(storageKeyDialogIndex > restoreDialogIndex);
    assert.ok(deleteDialogIndex > storageKeyDialogIndex);
  });

  it("binds the trigger, cancel, and confirm handlers with the download flow", async () => {
    const source = await readFile(backupSectionPath, "utf8");
    assert.equal(source.includes('const storageKeyDialog = element<HTMLDialogElement>("#backup-storage-key-dialog");'), true);
    assert.equal(
      source.includes('element<HTMLButtonElement>("#download-storage-key").addEventListener("click", () => {\n    storageKeyDialog.showModal();\n  });'),
      true
    );
    assert.equal(
      source.includes('element<HTMLButtonElement>("#backup-storage-key-cancel").addEventListener("click", () => {\n    storageKeyDialog.close();\n  });'),
      true
    );
    assert.equal(source.includes('element<HTMLButtonElement>("#backup-storage-key-confirm").addEventListener("click", () => {'), true);
    assert.equal(source.includes("storageKeyDialog.close();\n    const trigger = element<HTMLButtonElement>(\"#download-storage-key\");\n    trigger.disabled = true;\n    void downloadStorageKey(summary, trigger);"), true);
  });

  it("fetches the endpoint same-origin without caching, saves the blob, and renders the approved notices", async () => {
    const source = await readFile(backupSectionPath, "utf8");
    assert.equal(
      source.includes('const response = await fetch(ApiEndpoint.BackupStorageKey, {\n      credentials: "same-origin",\n      cache: "no-store"\n    });'),
      true
    );
    assert.equal(source.includes("link.download = storageKeyDownloadFileName;"), true);
    assert.equal(source.includes('const storageKeyDownloadFileName = "storage-key";'), true);
    assert.equal(source.includes("URL.revokeObjectURL(objectUrl);"), true);
    assert.equal(
      source.includes('summary.innerHTML = "<h2>Secret key downloaded</h2><p>Store the file somewhere safe. Backups do not include it.</p>";'),
      true
    );
    assert.equal(source.includes('summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;'), true);
    assert.equal(source.includes('const storageKeyDownloadFallbackError = "The secret key could not be downloaded.";'), true);
    assert.equal(source.includes("summary.focus();"), true);
  });

  it("disables the download trigger while backup-card operations are in flight", async () => {
    const source = await readFile(backupSectionPath, "utf8");
    assert.equal(
      source.includes('element<HTMLButtonElement>("#download-storage-key").disabled = disabled;'),
      true
    );
  });
});