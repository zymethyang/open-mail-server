import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { configurationWithListeners, loadConfiguration } from "../../../src/components/configuration/index.js";
import { ServerPort } from "../../../src/components/configuration/enums/serverPort.js";
import {
  defaultBindHost,
  defaultMaximumMessageBytes,
  defaultSecureWeb,
  defaultStorageDirectoryName,
  maximumConfigurableMessageBytes
} from "../../../src/components/configuration/constants/serverDefaults.js";
import { projectDirectoryFrom } from "../../../src/components/configuration/utils/projectDirectory.js";

describe("configuration edge cases", () => {
  it("returns correct default values from loadConfiguration", () => {
    const config = loadConfiguration();
    assert.equal(config.host, defaultBindHost);
    assert.equal(config.storageDirectory, path.join(projectDirectoryFrom(import.meta.url), defaultStorageDirectoryName));
    assert.equal(config.webPort, ServerPort.Web);
    assert.equal(config.smtpPort, ServerPort.Smtp);
    assert.equal(config.smtpSecurePort, ServerPort.SmtpSecure);
    assert.equal(config.smtpSubmissionPort, ServerPort.SmtpSubmission);
    assert.equal(config.imapPort, ServerPort.Imap);
    assert.equal(config.imapSecurePort, ServerPort.ImapSecure);
    assert.equal(config.pop3Port, ServerPort.Pop3);
    assert.equal(config.pop3SecurePort, ServerPort.Pop3Secure);
    assert.equal(config.maximumMessageBytes, defaultMaximumMessageBytes);
    assert.equal(config.configuredDomain, "");
    assert.equal(config.publicHostname, "");
    assert.equal(config.secureWeb, defaultSecureWeb);
  });

  it("preserves host and ports but updates secureWeb in configurationWithListeners", () => {
    const original = loadConfiguration();
    const listeners = {
      host: "192.168.1.100",
      webPort: 9443,
      smtpPort: 2525,
      smtpSecurePort: 2465,
      smtpSubmissionPort: 2587,
      imapPort: 2143,
      imapSecurePort: 2993,
      pop3Port: 2110,
      pop3SecurePort: 2995,
      secureWeb: false
    };
    const updated = configurationWithListeners(original, listeners);
    assert.equal(updated.host, original.host);
    assert.equal(updated.webPort, original.webPort);
    assert.equal(updated.smtpPort, original.smtpPort);
    assert.equal(updated.secureWeb, false);
  });

  it("handles unusual port numbers correctly", () => {
    const config = loadConfiguration();
    const listeners = {
      host: "10.0.0.1",
      webPort: 65535,
      smtpPort: 1025,
      smtpSecurePort: 1465,
      smtpSubmissionPort: 1587,
      imapPort: 1143,
      imapSecurePort: 1993,
      pop3Port: 1110,
      pop3SecurePort: 1995,
      secureWeb: true
    };
    const updated = configurationWithListeners(config, listeners);
    assert.equal(updated.host, config.host);
    assert.equal(updated.webPort, ServerPort.Web);
    assert.equal(updated.smtpPort, ServerPort.Smtp);
    assert.equal(updated.secureWeb, true);
  });

  it("handles empty storage directory path", () => {
    const config = loadConfiguration();
    const emptyStorageConfig = { ...config, storageDirectory: "" };
    assert.equal(emptyStorageConfig.storageDirectory, "");
    assert.ok(emptyStorageConfig.host);
    assert.ok(emptyStorageConfig.webPort > 0);
  });

  it("verifies ServerPort enum values are correct", () => {
    assert.equal(ServerPort.Http, 80);
    assert.equal(ServerPort.Web, 443);
    assert.equal(ServerPort.Smtp, 25);
    assert.equal(ServerPort.SmtpSecure, 465);
    assert.equal(ServerPort.SmtpSubmission, 587);
    assert.equal(ServerPort.Imap, 143);
    assert.equal(ServerPort.ImapSecure, 993);
    assert.equal(ServerPort.Pop3, 110);
    assert.equal(ServerPort.Pop3Secure, 995);
  });

  it("verifies default message size limits", () => {
    const config = loadConfiguration();
    assert.equal(config.maximumMessageBytes, defaultMaximumMessageBytes);
    assert.ok(defaultMaximumMessageBytes > 0);
    assert.ok(defaultMaximumMessageBytes <= maximumConfigurableMessageBytes);
    assert.equal(maximumConfigurableMessageBytes, 48 * 1024 * 1024);
  });

  it("handles secureWeb toggle in both directions", () => {
    const config = loadConfiguration();
    assert.equal(config.secureWeb, defaultSecureWeb);

    const secureOff = configurationWithListeners(config, {
      host: config.host,
      webPort: config.webPort,
      smtpPort: config.smtpPort,
      smtpSecurePort: config.smtpSecurePort,
      smtpSubmissionPort: config.smtpSubmissionPort,
      imapPort: config.imapPort,
      imapSecurePort: config.imapSecurePort,
      pop3Port: config.pop3Port,
      pop3SecurePort: config.pop3SecurePort,
      secureWeb: false
    });
    assert.equal(secureOff.secureWeb, false);

    const secureOn = configurationWithListeners(secureOff, {
      host: secureOff.host,
      webPort: secureOff.webPort,
      smtpPort: secureOff.smtpPort,
      smtpSecurePort: secureOff.smtpSecurePort,
      smtpSubmissionPort: secureOff.smtpSubmissionPort,
      imapPort: secureOff.imapPort,
      imapSecurePort: secureOff.imapSecurePort,
      pop3Port: secureOff.pop3Port,
      pop3SecurePort: secureOff.pop3SecurePort,
      secureWeb: true
    });
    assert.equal(secureOn.secureWeb, true);
  });

  it("preserves other configuration fields when updating listeners", () => {
    const original = loadConfiguration();
    const listeners = {
      host: "172.16.0.1",
      webPort: 8443,
      smtpPort: 2525,
      smtpSecurePort: 2465,
      smtpSubmissionPort: 2587,
      imapPort: 2143,
      imapSecurePort: 2993,
      pop3Port: 2110,
      pop3SecurePort: 2995,
      secureWeb: true
    };
    const updated = configurationWithListeners(original, listeners);
    assert.equal(updated.storageDirectory, original.storageDirectory);
    assert.equal(updated.maximumMessageBytes, original.maximumMessageBytes);
    assert.equal(updated.configuredDomain, original.configuredDomain);
    assert.equal(updated.publicHostname, original.publicHostname);
  });
});