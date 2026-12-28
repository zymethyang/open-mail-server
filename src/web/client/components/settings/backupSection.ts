import { ApiEndpoint } from "../../enums/apiEndpoint.js";
import { requestJson } from "../../http/jsonClient.js";
import { element } from "../../utils/element.js";
import { escapeHtml } from "../../utils/escapeHtml.js";
import { errorMessage } from "../../utils/errorMessage.js";

export function presentBackupName(backupName: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(backupName);
  if (!match) {
    return backupName;
  }
  const parsed = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
  if (Number.isNaN(parsed)) {
    return backupName;
  }
  return new Date(parsed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function backupListMarkup(backupNames: string[]): string {
  if (!backupNames.length) {
    return `<p id="backup-empty">No backups yet.</p>`;
  }
  const options = backupNames
    .map(
      (name, index) =>
        `<label class="choice" for="backup-selection-${index}"><input id="backup-selection-${index}" type="radio" name="backup-selection" value="${escapeHtml(name)}"> ${escapeHtml(presentBackupName(name))}</label>`
    )
    .join("");
  return `<fieldset id="backup-list" class="backup-list"><legend>Server backups</legend>${options}</fieldset>`;
}

function selectedBackupName(): string {
  const selected = document.querySelector<HTMLInputElement>('input[name="backup-selection"]:checked');
  return selected?.value || "";
}

function updateBackupActionButtons(): void {
  const selected = Boolean(selectedBackupName());
  element<HTMLButtonElement>("#restore-backup").disabled = !selected;
  element<HTMLButtonElement>("#delete-backup").disabled = !selected;
}

function setBackupControlsDisabled(disabled: boolean): void {
  element<HTMLButtonElement>("#create-backup").disabled = disabled;
  element<HTMLButtonElement>("#download-storage-key").disabled = disabled;
  element<HTMLButtonElement>("#backup-restore-confirm").disabled = disabled;
  element<HTMLButtonElement>("#backup-delete-confirm").disabled = disabled;
  document.querySelectorAll<HTMLInputElement>('input[name="backup-selection"]').forEach((input) => {
    input.disabled = disabled;
  });
  if (disabled) {
    element<HTMLButtonElement>("#restore-backup").disabled = true;
    element<HTMLButtonElement>("#delete-backup").disabled = true;
    return;
  }
  updateBackupActionButtons();
}

function bindBackupSelection(): void {
  document.querySelectorAll<HTMLInputElement>('input[name="backup-selection"]').forEach((input) => {
    input.addEventListener("change", () => {
      updateBackupActionButtons();
    });
  });
  updateBackupActionButtons();
}

async function refreshBackupList(summary: HTMLElement): Promise<void> {
  const payload = await requestJson<{ backups: string[] }>(ApiEndpoint.Backup);
  const listHost = element("#backup-list-host");
  listHost.innerHTML = backupListMarkup(payload.backups || []);
  bindBackupSelection();
  summary.className = "notice";
}

export function backupMarkupForPage(): string {
  return `<section class="card stack-card" id="backup-card">
      <h2>Backup</h2>
      <div id="backup-summary" class="error-summary" tabindex="-1" hidden></div>
      <p class="hint" id="backup-storage-key-notice">Keep the storage key secret. Backups do not include it.</p>
      <details id="settings-backup"><summary>Create and restore</summary>
        <div class="form-actions"><button id="create-backup" class="quiet-button" type="button">Create backup</button><button id="download-storage-key" class="quiet-button" type="button">Download secret key</button></div>
      <div id="backup-list-host"></div>
      <p class="hint">Restore replaces the mail store. The live storage key stays in place. The server restarts briefly to finish.</p>
      <div class="form-actions">
        <button id="delete-backup" class="danger-button" type="button" disabled>Delete</button>
        <button id="restore-backup" class="caution-button" type="button" disabled>Restore</button>
      </div></details>
    </section>
    <dialog id="backup-restore-dialog" class="modal" aria-labelledby="backup-restore-dialog-title">
      <h2 id="backup-restore-dialog-title">Restore this backup?</h2>
      <p>This replaces the mail store. The live storage key stays in place. The server restarts briefly; the console reconnects when it is ready.</p>
      <div class="form-actions">
        <button id="backup-restore-cancel" class="quiet-button" type="button">Cancel</button>
        <button id="backup-restore-confirm" class="caution-button" type="button">Restore</button>
      </div>
    </dialog>
    <dialog id="backup-storage-key-dialog" class="modal" aria-labelledby="backup-storage-key-dialog-title">
      <h2 id="backup-storage-key-dialog-title">Download the secret key?</h2>
      <p>This key decrypts all of your stored mail. Anyone with the file can read every message. Keep it secret and store it somewhere safe.</p>
      <div class="form-actions">
        <button id="backup-storage-key-cancel" class="quiet-button" type="button">Cancel</button>
        <button id="backup-storage-key-confirm" class="caution-button" type="button">Download key</button>
      </div>
    </dialog>
    <dialog id="backup-delete-dialog" class="modal" aria-labelledby="backup-delete-dialog-title">
      <h2 id="backup-delete-dialog-title">Delete this backup?</h2>
      <p>This permanently removes the selected server backup. The live mail store is not changed.</p>
      <div class="form-actions">
        <button id="backup-delete-cancel" class="quiet-button" type="button">Cancel</button>
        <button id="backup-delete-confirm" class="danger-button" type="button">Delete</button>
      </div>
    </dialog>`;
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitUntilServerReachable(maximumAttempts = 90, delayMilliseconds = 1000): Promise<boolean> {
  const downtimeDeadline = Date.now() + 15_000;
  let sawUnreachable = false;
  while (!sawUnreachable && Date.now() < downtimeDeadline) {
    try {
      await fetch("/health", { credentials: "same-origin", cache: "no-store" });
    } catch {
      sawUnreachable = true;
      break;
    }
    await delay(250);
  }
  for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
    try {
      const response = await fetch("/health", { credentials: "same-origin", cache: "no-store" });
      if (response.status > 0) {
        return true;
      }
    } catch {
      // Server is still restarting.
    }
    await delay(delayMilliseconds);
  }
  return false;
}

async function finishRestoreReconnect(summary: HTMLElement): Promise<void> {
  summary.className = "notice";
  summary.hidden = false;
  summary.innerHTML = "<h2>Reconnecting…</h2><p>Waiting for the server to come back.</p>";
  const reachable = await waitUntilServerReachable();
  if (!reachable) {
    summary.className = "error-summary";
    summary.hidden = false;
    summary.innerHTML =
      "<h2>There is a problem</h2><p>Could not reconnect to the server. Refresh the page when it is available.</p>";
    setBackupControlsDisabled(false);
    summary.focus();
    return;
  }
  try {
    await refreshBackupList(summary);
  } catch {
  }
  setBackupControlsDisabled(false);
  summary.className = "notice";
  summary.hidden = false;
  summary.innerHTML = "<h2>Backup restored</h2><p>The mail store is in place again. The live storage key was left unchanged.</p>";
  summary.focus();
}

const storageKeyDownloadFileName = "storage-key";
const storageKeyDownloadFallbackError = "The secret key could not be downloaded.";

async function readStorageKeyErrorResponse(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    const message = typeof payload.error === "string" ? payload.error.trim() : "";
    return message || storageKeyDownloadFallbackError;
  } catch {
    return storageKeyDownloadFallbackError;
  }
}

function saveStorageKeyBlob(blob: Blob): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = storageKeyDownloadFileName;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

async function downloadStorageKey(summary: HTMLElement, trigger: HTMLButtonElement): Promise<void> {
  try {
    const response = await fetch(ApiEndpoint.BackupStorageKey, {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!response.ok) {
      throw new Error(await readStorageKeyErrorResponse(response));
    }
    saveStorageKeyBlob(await response.blob());
    summary.className = "notice";
    summary.hidden = false;
    summary.innerHTML = "<h2>Secret key downloaded</h2><p>Store the file somewhere safe. Backups do not include it.</p>";
  } catch (error) {
    summary.className = "error-summary";
    summary.hidden = false;
    summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
    summary.focus();
  } finally {
    trigger.disabled = false;
  }
}

export function bindBackupCard(initialBackups: string[]): void {
  const summary = element<HTMLElement>("#backup-summary");
  const listHost = element("#backup-list-host");
  listHost.innerHTML = backupListMarkup(initialBackups);
  bindBackupSelection();
  const restoreDialog = element<HTMLDialogElement>("#backup-restore-dialog");
  const deleteDialog = element<HTMLDialogElement>("#backup-delete-dialog");
  const storageKeyDialog = element<HTMLDialogElement>("#backup-storage-key-dialog");
  element<HTMLButtonElement>("#create-backup").addEventListener("click", () => {
    setBackupControlsDisabled(true);
    summary.className = "notice";
    summary.hidden = false;
    summary.innerHTML = "<h2>Creating backup</h2><p>Copying the mail store.</p>";
    void requestJson<{ backupName: string }>(ApiEndpoint.Backup, { method: "POST", body: "{}" })
      .then(async (payload) => {
        await refreshBackupList(summary);
        setBackupControlsDisabled(false);
        summary.hidden = false;
        summary.innerHTML = `<h2>Backup created</h2><p>Saved as ${escapeHtml(presentBackupName(payload.backupName))}.</p>`;
      })
      .catch((error: unknown) => {
        summary.className = "error-summary";
        summary.hidden = false;
        summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
        setBackupControlsDisabled(false);
        summary.focus();
      });
  });
  element<HTMLButtonElement>("#delete-backup").addEventListener("click", () => {
    if (!selectedBackupName()) {
      return;
    }
    deleteDialog.showModal();
  });
  element<HTMLButtonElement>("#backup-delete-cancel").addEventListener("click", () => {
    deleteDialog.close();
  });
  element<HTMLButtonElement>("#backup-delete-confirm").addEventListener("click", () => {
    const backupName = selectedBackupName();
    if (!backupName) {
      deleteDialog.close();
      return;
    }
    const label = presentBackupName(backupName);
    deleteDialog.close();
    setBackupControlsDisabled(true);
    summary.className = "notice";
    summary.hidden = false;
    summary.innerHTML = "<h2>Deleting backup</h2><p>Removing the selected server backup.</p>";
    void requestJson<{ deleted: boolean; backupName: string }>(ApiEndpoint.Backup, {
      method: "DELETE",
      body: JSON.stringify({ backupName })
    })
      .then(async () => {
        await refreshBackupList(summary);
        setBackupControlsDisabled(false);
        summary.hidden = false;
        summary.innerHTML = `<h2>Backup deleted</h2><p>Removed ${escapeHtml(label)}.</p>`;
        summary.focus();
      })
      .catch((error: unknown) => {
        summary.className = "error-summary";
        summary.hidden = false;
        summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
        setBackupControlsDisabled(false);
        summary.focus();
      });
  });
  element<HTMLButtonElement>("#restore-backup").addEventListener("click", () => {
    if (!selectedBackupName()) {
      return;
    }
    restoreDialog.showModal();
  });
  element<HTMLButtonElement>("#backup-restore-cancel").addEventListener("click", () => {
    restoreDialog.close();
  });
  element<HTMLButtonElement>("#backup-restore-confirm").addEventListener("click", () => {
    const backupName = selectedBackupName();
    if (!backupName) {
      restoreDialog.close();
      return;
    }
    restoreDialog.close();
    setBackupControlsDisabled(true);
    summary.className = "notice";
    summary.hidden = false;
    summary.innerHTML = "<h2>Restoring…</h2><p>Replacing the mail store.</p>";
    void requestJson<{ restored: boolean; backupName: string; restarting?: boolean }>(ApiEndpoint.BackupRestore, {
      method: "POST",
      body: JSON.stringify({ backupName })
    })
      .then(async () => {
        await finishRestoreReconnect(summary);
      })
      .catch(async (error: unknown) => {
        if (error instanceof TypeError) {
          await finishRestoreReconnect(summary);
          return;
        }
        summary.className = "error-summary";
        summary.hidden = false;
        summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
        setBackupControlsDisabled(false);
        summary.focus();
      });
  });
  element<HTMLButtonElement>("#download-storage-key").addEventListener("click", () => {
    storageKeyDialog.showModal();
  });
  element<HTMLButtonElement>("#backup-storage-key-cancel").addEventListener("click", () => {
    storageKeyDialog.close();
  });
  element<HTMLButtonElement>("#backup-storage-key-confirm").addEventListener("click", () => {
    storageKeyDialog.close();
    const trigger = element<HTMLButtonElement>("#download-storage-key");
    trigger.disabled = true;
    void downloadStorageKey(summary, trigger);
  });
}