import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConsoleBrowser } from "../../support/consoleBrowser.js";
import { requestJson, startWebConsole } from "../../support/webConsole.js";
import { delay, waitFor } from "./helpers.js";

describe("backup settings in the browser - delete", () => {
  it("deletes one selected backup after confirmation without restarting", { timeout: 180000 }, async () => {
    let restartRequested = 0;
    const consoleServer = await startWebConsole({
      requestProcessRestart() {
        restartRequested += 1;
      }
    });
    const browser = await ConsoleBrowser.open();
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
      const first = await requestJson(consoleServer.baseUrl, "POST", "/api/admin/backup", undefined, setup.cookieHeader);
      assert.equal(first.status, 201);
      const firstName = String(first.payload.backupName);
      const second = await requestJson(consoleServer.baseUrl, "POST", "/api/admin/backup", undefined, setup.cookieHeader);
      assert.equal(second.status, 201);
      const secondName = String(second.payload.backupName);

      await browser.openAddress(`${consoleServer.baseUrl}/`);
      await browser.signIn("ada@acme.test", "correct-horse");
      await browser.followPath("/admin/settings");
      await waitFor(
        browser,
        "The Backup fold should be present",
        `(() => {
          const fold = document.querySelector("#settings-backup");
          if (!(fold instanceof HTMLDetailsElement)) {
            return "waiting";
          }
          fold.open = true;
          return "ready";
        })()`
      );
      await waitFor(
        browser,
        "Both backups should appear",
        `(() => {
          const inputs = [...document.querySelectorAll('input[name="backup-selection"]')];
          return inputs.length >= 2 ? "ready" : "waiting";
        })()`
      );
      const expectedLabel = String(
        await browser.script(`(() => {
          const stamp = ${JSON.stringify(firstName)};
          const match = /^(\\d{4}-\\d{2}-\\d{2})T(\\d{2})-(\\d{2})-(\\d{2})-(\\d{3})Z$/.exec(stamp);
          if (!match) {
            return "";
          }
          const parsed = Date.parse(match[1] + "T" + match[2] + ":" + match[3] + ":" + match[4] + "." + match[5] + "Z");
          return new Date(parsed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
        })()`)
      );
      assert.ok(expectedLabel);
      await browser.press(`input[name="backup-selection"][value=${JSON.stringify(firstName)}]`);
      await browser.press("#delete-backup");
      const dialogBody = await waitFor(
        browser,
        "The delete dialog should show the approved body copy",
        `(() => {
          const dialog = document.querySelector("#backup-delete-dialog");
          if (!(dialog instanceof HTMLDialogElement) || !dialog.open) {
            return "waiting";
          }
          const title = document.querySelector("#backup-delete-dialog-title");
          const body = dialog.querySelector("p");
          return JSON.stringify({
            title: title instanceof HTMLElement ? title.textContent.trim() : "",
            body: body instanceof HTMLElement ? body.textContent.trim() : ""
          });
        })()`
      );
      const dialogState = JSON.parse(dialogBody) as { title: string; body: string };
      assert.equal(dialogState.title, "Delete this backup?");
      assert.equal(
        dialogState.body,
        "This permanently removes the selected server backup. The live mail store is not changed."
      );
      await browser.press("#backup-delete-cancel");
      const stillListed = await waitFor(
        browser,
        "Cancel should leave both backups listed",
        `(() => {
          const values = [...document.querySelectorAll('input[name="backup-selection"]')].map((input) =>
            input instanceof HTMLInputElement ? input.value : ""
          );
          return values.includes(${JSON.stringify(firstName)}) && values.includes(${JSON.stringify(secondName)})
            ? "ready"
            : "waiting";
        })()`
      );
      assert.equal(stillListed, "ready");

      await browser.press(`input[name="backup-selection"][value=${JSON.stringify(firstName)}]`);
      await browser.press("#delete-backup");
      await browser.press("#backup-delete-confirm");
      const deletedNotice = await waitFor(
        browser,
        "Confirming delete should show Backup deleted without reconnecting",
        `(() => {
          const summary = document.querySelector("#backup-summary");
          if (!(summary instanceof HTMLElement) || summary.hidden || !summary.innerText.includes("Backup deleted")) {
            return "waiting";
          }
          if (summary.innerText.includes("Reconnecting") || summary.innerText.includes("Restoring")) {
            return "waiting";
          }
          const values = [...document.querySelectorAll('input[name="backup-selection"]')].map((input) =>
            input instanceof HTMLInputElement ? input.value : ""
          );
          const deleteButton = document.querySelector("#delete-backup");
          const restoreButton = document.querySelector("#restore-backup");
          return JSON.stringify({
            text: summary.innerText.replace(/\\s+/g, " ").trim(),
            values,
            deleteDisabled: deleteButton instanceof HTMLButtonElement ? deleteButton.disabled : null,
            restoreDisabled: restoreButton instanceof HTMLButtonElement ? restoreButton.disabled : null
          });
        })()`
      );
      const deletedState = JSON.parse(deletedNotice) as {
        text: string;
        values: string[];
        deleteDisabled: boolean;
        restoreDisabled: boolean;
      };
      assert.equal(deletedState.text, `Backup deleted Removed ${expectedLabel}.`);
      assert.deepEqual(deletedState.values, [secondName]);
      assert.equal(deletedState.deleteDisabled, true);
      assert.equal(deletedState.restoreDisabled, true);
      await delay(50);
      assert.equal(restartRequested, 0);
    } finally {
      await browser.close();
      await consoleServer.stop();
    }
  });
});