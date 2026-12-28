import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SettingsRepository } from "../../../src/components/settings/index.js";
import type { SettingsRepository as SettingsRepositoryContract } from "../../../src/components/settings/interfaces/settings.js";
import { RelaySecurity } from "../../../src/components/settings/enums/relaySecurity.js";
import { ServerPort } from "../../../src/components/configuration/enums/serverPort.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import { statusCodeOf } from "../../support/statusCode.js";

describe("settings defaults", () => {
  it("returns correct default listener ports", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      assert.equal(settings.listeners.webPort, ServerPort.Web);
      assert.equal(settings.listeners.smtpPort, ServerPort.Smtp);
      assert.equal(settings.listeners.smtpSecurePort, ServerPort.SmtpSecure);
      assert.equal(settings.listeners.smtpSubmissionPort, ServerPort.SmtpSubmission);
      assert.equal(settings.listeners.imapPort, ServerPort.Imap);
      assert.equal(settings.listeners.imapSecurePort, ServerPort.ImapSecure);
      assert.equal(settings.listeners.pop3Port, ServerPort.Pop3);
      assert.equal(settings.listeners.pop3SecurePort, ServerPort.Pop3Secure);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("returns correct default bind host", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      assert.equal(settings.listeners.host, "0.0.0.0");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("returns default relay configuration", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      assert.equal(settings.relay.enabled, false);
      assert.equal(settings.relay.host, "");
      assert.equal(settings.relay.port, ServerPort.SmtpSubmission);
      assert.equal(settings.relay.security, RelaySecurity.StartTls);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("returns default storage limits", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      assert.equal(settings.limits.maximumMessageBytes, 25 * 1024 * 1024);
      assert.ok(settings.limits.mailboxQuotaBytes >= settings.limits.maximumMessageBytes);
      assert.equal(settings.limits.maximumUnauthenticatedConnections, 20);
      assert.equal(settings.limits.maximumUnauthenticatedMessages, 20);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("returns secureWeb as true by default", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      assert.equal(settings.listeners.secureWeb, true);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});

describe("settings validation edge cases", () => {
  it("rejects hostname with spaces", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "bad host",
          relay: { enabled: false, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("rejects relay enabled with empty host", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "",
          relay: { enabled: true, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("rejects invalid relay port/security combination", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "",
          relay: { enabled: false, host: "smtp.test", port: 25, username: "", password: "", security: RelaySecurity.Plain }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("rejects TLS on submission port", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "",
          relay: { enabled: false, host: "smtp.test", port: 587, username: "", password: "", security: RelaySecurity.Tls }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("rejects STARTTLS on secure port", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "",
          relay: { enabled: false, host: "smtp.test", port: 465, username: "", password: "", security: RelaySecurity.StartTls }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("rejects invalid security value", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await assert.rejects(
        () => repository.update({
          publicHostname: "",
          relay: { enabled: false, host: "", port: 587, username: "", password: "", security: "invalid" as RelaySecurity }
        }),
        (error: unknown) => statusCodeOf(error) === 400
      );
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});

describe("settings persistence edge cases", () => {
  it("cleans hostname by trimming, lowercasing, and removing trailing dot", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "  Mail.Acme.Test.  ",
        relay: { enabled: false, host: "  SMTP.Example.Test  ", port: 587, username: "", password: "", security: RelaySecurity.StartTls }
      });
      assert.equal(result.publicHostname, "mail.acme.test");
      assert.equal(result.relay.host, "smtp.example.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("preserves relay password when update omits it", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "smtp.test", port: 587, username: "user", password: "secret123", security: RelaySecurity.StartTls }
      });
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "smtp.test", port: 587, username: "user", password: "", security: RelaySecurity.StartTls }
      });
      assert.equal(result.relay.passwordSaved, true);
      const stored = await repository.read();
      assert.equal(stored.relay.password, "secret123");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("presents settings without exposing password", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const settings = await repository.read();
      const presented = repository.present(settings);
      assert.equal("password" in presented.relay, false);
      assert.equal(presented.relay.passwordSaved, false);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("trims relay username", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "smtp.test", port: 587, username: "  user  ", password: "", security: RelaySecurity.StartTls }
      });
      assert.equal(result.relay.username, "user");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("accepts IP address as relay host", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: true, host: "192.168.1.100", port: 587, username: "", password: "", security: RelaySecurity.StartTls }
      });
      assert.equal(result.relay.host, "192.168.1.100");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("persists and reloads settings correctly", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      await repository.update({
        publicHostname: "mail.persist.test",
        relay: { enabled: true, host: "relay.persist.test", port: 465, username: "persistuser", password: "persistpass", security: RelaySecurity.Tls }
      });
      const reloaded = await repository.read();
      assert.equal(reloaded.publicHostname, "mail.persist.test");
      assert.equal(reloaded.relay.enabled, true);
      assert.equal(reloaded.relay.host, "relay.persist.test");
      assert.equal(reloaded.relay.port, 465);
      assert.equal(reloaded.relay.security, RelaySecurity.Tls);
      assert.equal(reloaded.relay.password, "persistpass");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});

describe("settings limits edge cases", () => {
  it("clamps maximumMessageBytes to valid range", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls },
        limits: { maximumMessageBytes: 100 }
      });
      assert.ok(result.limits.maximumMessageBytes >= 1024);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("clamps maximumUnauthenticatedConnections to valid range", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls },
        limits: { maximumUnauthenticatedConnections: 1000 }
      });
      assert.ok(result.limits.maximumUnauthenticatedConnections <= 500);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("clamps maximumUnauthenticatedMessages to valid range", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls },
        limits: { maximumUnauthenticatedMessages: 5000 }
      });
      assert.ok(result.limits.maximumUnauthenticatedMessages <= 1000);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("mailboxQuotaBytes is at least maximumMessageBytes", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository: SettingsRepositoryContract = new SettingsRepository(storageDirectory);
    try {
      const result = await repository.update({
        publicHostname: "",
        relay: { enabled: false, host: "", port: 587, username: "", password: "", security: RelaySecurity.StartTls },
        limits: { maximumMessageBytes: 1024 * 1024 }
      });
      assert.ok(result.limits.mailboxQuotaBytes >= result.limits.maximumMessageBytes);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});