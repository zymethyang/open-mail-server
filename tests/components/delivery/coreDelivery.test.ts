import assert from "node:assert/strict";
import { describe, it } from "node:test";
import path from "node:path";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";
import { ActivityAction } from "../../../src/components/activity/enums/activityAction.js";
import { ActivityResult } from "../../../src/components/activity/enums/activityResult.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";
import type { MailExchangeResolver } from "../../../src/components/mailExchange/interfaces/mailExchange.js";
import { MailProtocol } from "../../../src/components/protocol/enums/mailProtocol.js";
import { RelaySecurity } from "../../../src/components/settings/enums/relaySecurity.js";
import type { MailRelaySettings } from "../../../src/components/settings/interfaces/settings.js";
import { createTemporaryStorage, removeTemporaryStorage, startSmtpSink, openDelivery, openSecureStorage, deliveryRequest, listJson, setupAdministrator } from "./helpers.js";
import { statusCodeOf } from "../../support/statusCode.js";

describe("delivery service - core delivery", { concurrency: 1 }, () => {
  it("stores local mail, relays outside mail, and queues a failure", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    const failing: MailExchangeResolver = {
      async resolve() {
        throw new Error("The other mail server is down");
      }
    };
    try {
      const local = await openDelivery(storageDirectory, {
        async resolve() {
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(local.accountRepository);
      await local.accountRepository.createAccount({
        address: "bea@acme.test",
        displayName: "Bea Member",
        password: "member-horse",
        role: AccountRole.Member,
        domain: "acme.test"
      });

      const unavailable = await openDelivery(storageDirectory, failing, "");
      await assert.rejects(() => unavailable.deliveryService.deliver(deliveryRequest("ada@acme.test", ["bea@acme.test"])), (error: unknown) => statusCodeOf(error) === 450);
      await assert.rejects(() => local.deliveryService.deliver(deliveryRequest("ada@acme.test", [])), (error: unknown) => statusCodeOf(error) === 550);
      await assert.rejects(
        () => local.deliveryService.deliver({ ...deliveryRequest("ada@acme.test", ["bea@acme.test"]), rawBuffer: Buffer.alloc(0) }),
        (error: unknown) => statusCodeOf(error) === 550
      );
      await assert.rejects(
        () =>
          local.deliveryService.deliver({
            ...deliveryRequest("someone@acme.test", ["bea@acme.test"]),
            authenticatedAddress: "ada@acme.test"
          }),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message.includes("signed-in")
      );
      await assert.rejects(
        () => local.deliveryService.deliver(deliveryRequest("outside@example.test", ["missing@acme.test"])),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message.includes("does not exist")
      );
      await assert.rejects(
        () => local.deliveryService.deliver(deliveryRequest("ada@acme.test", ["missing@acme.test", "other@acme.test"])),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message === "Mailboxes missing@acme.test, other@acme.test do not exist"
      );
      await assert.rejects(
        () => local.deliveryService.deliver(deliveryRequest("ada@acme.test", ["bea@acme.test", "missing@acme.test"])),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message === "Mailbox missing@acme.test does not exist"
      );
      assert.equal((await local.messageRepository.listMessages("bea@acme.test", "inbox")).length, 0);
      await assert.rejects(
        () => local.deliveryService.deliver(deliveryRequest("outside@example.test", ["person@example.test"])),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message.includes("Relay denied")
      );

      const stored = await local.deliveryService.deliver(
        deliveryRequest("outside@example.test", ["Ada@acme.test", "ada@acme.test", "bea@acme.test"], "Hello from outside")
      );
      assert.deepEqual(stored.localRecipients, ["ada@acme.test", "bea@acme.test"]);
      assert.equal(stored.externalRecipients.length, 0);
      const storedMessage = await local.messageRepository.readMessage("ada@acme.test", "inbox", (await local.messageRepository.listMessages("ada@acme.test", "inbox"))[0].identifier);
      assert.equal(storedMessage.text, "Hello from outside");
      assert.equal((await local.messageRepository.listMessages("ada@acme.test", "inbox"))[0].rawEncoded, "");
      assert.equal((await local.messageRepository.listMessages("bea@acme.test", "inbox")).length, 1);

      const relayed = await local.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Leaving the building"),
        authenticatedAddress: "ada@acme.test"
      });
      assert.deepEqual(relayed.externalRecipients, ["person@example.test"]);
      assert.equal(relayed.queuedRecipients.length, 0);
      assert.equal(sink.messages.some((message) => message.includes("Leaving the building")), true);
      assert.equal((await local.messageRepository.listMessages("ada@acme.test", "sent")).length, 1);

      const blocked = await openDelivery(storageDirectory, failing);
      const queued = await blocked.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Please retry"),
        authenticatedAddress: "ada@acme.test"
      });
      assert.deepEqual(queued.queuedRecipients, ["person@example.test"]);
      assert.match(queued.warning, /down/);
      assert.equal(await blocked.deliveryService.queuedCount(), 1);
      const events = await local.activityLogger.query({
        protocol: MailProtocol.Smtp,
        result: ActivityResult.Accepted,
        search: "person@example.test",
        limit: 10
      });
      assert.equal(events.some((event) => event.detail === "relayed"), true);
      assert.equal(events[0].action, ActivityAction.Deliver);
      assert.equal(events[0].protocol, MailProtocol.Smtp);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("retries a queued message and bounces after the last attempt", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    let fail = true;
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve() {
          if (fail) {
            throw new Error("still down");
          }
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(opened.accountRepository);
      const queued = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Retry me"),
        authenticatedAddress: "ada@acme.test"
      });
      assert.equal(queued.queuedRecipients.length, 1);
      await opened.deliveryService.processQueue();
      assert.equal(sink.messages.length, 0);
      const queueDirectory = path.join(storageDirectory, "outbound-queue");
      const names = await listJson(queueDirectory);
      assert.equal(names.length, 1);
      const item = await readJson<{ nextAttemptAt: string; attempts: number }>(path.join(queueDirectory, names[0]));
      item.nextAttemptAt = new Date(Date.now() - 1000).toISOString();
      await writeJson(path.join(queueDirectory, names[0]), item);
      fail = false;
      await opened.deliveryService.processQueue();
      assert.equal(sink.messages.some((message) => message.includes("Retry me")), true);
      assert.equal(await opened.deliveryService.queuedCount(), 0);

      fail = true;
      const identifier = "bounceattempt000000000001";
      await writeJson(path.join(queueDirectory, `${identifier}.json`), {
        identifier,
        serverDomain: "acme.test",
        senderAddress: "ada@acme.test",
        authenticatedAddress: "ada@acme.test",
        recipientAddresses: ["person@example.test"],
        rawEncoded: Buffer.from("Subject: Bounce\r\n\r\nRetry me\r\n").toString("base64"),
        attempts: 7,
        nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
        lastError: "still down"
      });
      await opened.deliveryService.processQueue();
      assert.equal(await opened.deliveryService.queuedCount(), 0);
      const inbox = await opened.messageRepository.listMessages("ada@acme.test", "inbox");
      assert.equal(inbox.some((message) => message.subject === "Delivery failed"), true);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("sends through a configured relay", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    try {
      const relay: MailRelaySettings = {
        enabled: true,
        host: "127.0.0.1",
        port: sink.port,
        username: "relay-user",
        password: "relay-secret",
        security: RelaySecurity.Plain
      };
      const opened = await openDelivery(
        storageDirectory,
        {
          async resolve() {
            throw new Error("direct delivery should not be used");
          }
        },
        "acme.test",
        relay
      );
      await setupAdministrator(opened.accountRepository);
      const result = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Through the relay"),
        authenticatedAddress: "ada@acme.test"
      });
      assert.equal(result.queuedRecipients.length, 0);
      assert.equal(sink.messages.some((message) => message.includes("Through the relay")), true);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("bounces a missing company mailbox back to the signed-in sender", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve() {
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(opened.accountRepository);
      await opened.accountRepository.createAccount({
        address: "bea@acme.test",
        displayName: "Bea Member",
        password: "member-horse",
        role: AccountRole.Member,
        domain: "acme.test"
      });
      const missing = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["admin@acme.test"], "For admin"),
        authenticatedAddress: "ada@acme.test",
        bounceMissingMailboxes: true
      });
      assert.deepEqual(missing.localRecipients, []);
      const several = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["admin@acme.test", "acme@acme.test"], "For both"),
        authenticatedAddress: "ada@acme.test",
        bounceMissingMailboxes: true
      });
      assert.deepEqual(several.localRecipients, []);
      const mixed = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["bea@acme.test", "admin@acme.test"], "For Bea and admin"),
        authenticatedAddress: "ada@acme.test",
        bounceMissingMailboxes: true
      });
      assert.deepEqual(mixed.localRecipients, ["bea@acme.test"]);
      assert.equal((await opened.messageRepository.listMessages("bea@acme.test", "inbox")).length, 1);
      assert.equal(await opened.accountRepository.exists("admin@acme.test"), false);
      const sent = await opened.messageRepository.listMessages("ada@acme.test", "sent");
      assert.equal(sent.length, 3);
      const inbox = await opened.messageRepository.listMessages("ada@acme.test", "inbox");
      assert.equal(inbox.filter((message) => message.subject === "Delivery failed").length, 3);
      assert.equal(inbox.some((message) => (message.snippet || "").includes("admin@acme.test is not a mailbox on this server.")), true);
      assert.equal(inbox.some((message) => (message.snippet || "").includes("admin@acme.test, acme@acme.test")), true);
      const events = await opened.activityLogger.query({ protocol: "", result: ActivityResult.Failed, search: "admin@acme.test", limit: 10 });
      assert.equal(events.length, 3);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("sends a queued message once when two passes overlap and waits until it is due", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    try {
      await openSecureStorage(storageDirectory);
      const resolver: MailExchangeResolver = {
        async resolve() {
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      };
      const first = await openDelivery(storageDirectory, resolver);
      const second = await openDelivery(storageDirectory, resolver);
      await setupAdministrator(first.accountRepository);
      const raw = Buffer.from("From: ada@acme.test\r\nTo: person@example.test\r\nSubject: Once\r\n\r\nOne copy\r\n");
      await writeJson(path.join(storageDirectory, "outbound-queue", "queued-once.json"), {
        identifier: "queued-once",
        serverDomain: "acme.test",
        senderAddress: "ada@acme.test",
        authenticatedAddress: "ada@acme.test",
        recipientAddresses: ["person@example.test"],
        rawEncoded: raw.toString("base64"),
        attempts: 0,
        nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
        lastError: ""
      });
      await Promise.all([first.deliveryService.processQueue(), second.deliveryService.processQueue()]);
      assert.equal(sink.messages.length, 1);
      assert.equal(sink.messages[0].includes("One copy"), true);
      assert.equal(await first.deliveryService.queuedCount(), 0);

      await writeJson(path.join(storageDirectory, "outbound-queue", "queued-later.json"), {
        identifier: "queued-later",
        serverDomain: "acme.test",
        senderAddress: "ada@acme.test",
        authenticatedAddress: "ada@acme.test",
        recipientAddresses: ["person@example.test"],
        rawEncoded: raw.toString("base64"),
        attempts: 1,
        nextAttemptAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        lastError: "waiting"
      });
      await first.deliveryService.processQueue();
      assert.equal(sink.messages.length, 1);
      assert.equal(await first.deliveryService.queuedCount(), 1);
      const resent = await first.deliveryService.resendFailedEmail(["queued-later"]);
      assert.deepEqual(resent.sent, ["queued-later"]);
      assert.equal(sink.messages.length, 2);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("queues direct delivery when the other mail server does not offer TLS", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve() {
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(opened.accountRepository);
      const result = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Needs TLS"),
        authenticatedAddress: "ada@acme.test"
      });
      assert.deepEqual(result.queuedRecipients, ["person@example.test"]);
      assert.match(result.warning, /did not offer TLS/);
      assert.equal(sink.messages.length, 0);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });
});