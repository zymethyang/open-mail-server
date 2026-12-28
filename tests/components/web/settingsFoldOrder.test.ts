import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

const settingsClientPath = path.join(process.cwd(), "src/web/client/components/settings/index.ts");
const certificateSectionPath = path.join(process.cwd(), "src/web/client/components/settings/certificateSection.ts");
const backupSectionPath = path.join(process.cwd(), "src/web/client/components/settings/backupSection.ts");

describe("settings fold order and defaults", () => {
  it("renders Certificate, DNS, settings form, Backup, then Listeners with approved defaults", async () => {
    const source = await readFile(settingsClientPath, "utf8");
    const certificateSource = await readFile(certificateSectionPath, "utf8");
    const backupSource = await readFile(backupSectionPath, "utf8");
    const combined = source + certificateSource + backupSource;
    
    const certificateCallIndex = source.indexOf("certificateMarkupForPage()");
    const dnsCallIndex = source.indexOf("renderDnsRecords(summary.hosting)");
    const settingsFormIndex = source.indexOf('id="settings-form"');
    const backupCallIndex = source.indexOf("backupMarkupForPage()");
    const listenersIndex = source.indexOf('fold("Listeners"');
    assert.ok(certificateCallIndex > 0);
    assert.ok(dnsCallIndex > certificateCallIndex);
    assert.ok(settingsFormIndex > dnsCallIndex);
    assert.ok(backupCallIndex > settingsFormIndex);
    assert.ok(listenersIndex > backupCallIndex);

    assert.equal(
      certificateSource.includes('<div id="certificate-details"><p class="hint">Loading the current certificate.</p></div>'),
      true
    );
    assert.equal(certificateSource.includes('id="certificate-mode"'), true);
    assert.equal(certificateSource.includes('id="certificate-mode-upload"'), true);
    assert.equal(certificateSource.includes('id="certificate-mode-lets-encrypt"'), true);
    assert.equal(certificateSource.includes('id="certificate-mode-upload-panel"'), true);
    assert.equal(certificateSource.includes('id="certificate-mode-lets-encrypt-panel"'), true);
    assert.equal(certificateSource.includes("How do you want to manage the certificate?"), true);
    assert.equal(certificateSource.includes("Upload your own certificate"), true);
    assert.equal(certificateSource.includes("selectCertificateMode"), true);
    assert.equal(certificateSource.includes("applyCertificateModePanels"), true);
    assert.equal(certificateSource.includes('id="certificate-acme-button"'), true);
    assert.equal(certificateSource.includes('id="certificate-acme-dialog"'), true);
    assert.equal(source.includes("Public name"), false);
    assert.equal(source.includes("settings-hostname"), false);
    assert.equal(source.includes("settings-public-name"), false);
    assert.equal(source.includes("Storage limits and the relay apply now."), true);
    assert.equal(source.includes("The public name and relay apply now."), false);
    const firstFoldAfterForm = /fold\(\s*"([^"]+)"/.exec(source.slice(settingsFormIndex));
    assert.ok(firstFoldAfterForm);
    assert.equal(firstFoldAfterForm[1], "Storage limits");
    assert.match(source, /fold\(\s*"Storage limits"[\s\S]*?false,\s*"settings-storage-limits"/);
    assert.match(source, /relay\.enabled,\s*"settings-outgoing-relay"/);
    assert.match(backupSource, /Create and restore/);
    assert.match(source, /fold\("Listeners", listenerList\(summary\.listeners, summary\.publicPorts\), false, "settings-listeners"\)/);
    assert.equal(combined.includes("localStorage"), false);
    assert.equal(backupSource.includes('id="backup-restore-dialog"'), true);
    assert.equal(backupSource.includes('id="backup-delete-dialog"'), true);
    assert.ok(backupSource.indexOf('id="backup-restore-dialog"') > backupSource.indexOf("Create and restore"));
    assert.equal(source.includes('element<HTMLDetailsElement>("#settings-public-name").open = true'), false);
    assert.equal(source.includes('element<HTMLDetailsElement>("#settings-outgoing-relay").open = true'), true);
  });
});
