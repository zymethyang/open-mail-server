import assert from "node:assert/strict";
import { describe, it } from "node:test";
import path from "node:path";
import { ActivityResult } from "../../../src/components/activity/enums/activityResult.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";
import { MailProtocol } from "../../../src/components/protocol/enums/mailProtocol.js";
import { createTemporaryStorage, removeTemporaryStorage, startSmtpSink, openDelivery, deliveryRequest, queuedFailure, setupAdministrator } from "./helpers.js";
import { statusCodeOf } from "../../support/statusCode.js";

describe("delivery service - failed email", { concurrency: 1 }, () => {
  it("lists failed email and resends the selection or every waiting message", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve(domain) {
          if (domain === "blocked.example") {
            throw new Error("still down");
          }
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(opened.accountRepository);
      const queueDirectory = path.join(storageDirectory, "outbound-queue");
      const first = queuedFailure("firstfailure000001", "person@example.test", "First failure");
      const second = queuedFailure("secondfailure00001", "held@blocked.example", "Second failure");
      await writeJson(path.join(queueDirectory, `${first.identifier}.json`), first);
      await writeJson(path.join(queueDirectory, `${second.identifier}.json`), second);

      const listed = await opened.deliveryService.listFailedEmail();
      assert.deepEqual(listed.map((message) => message.subject).sort(), ["First failure", "Second failure"]);
      assert.equal(listed.every((message) => message.lastError === "The other mail server is down"), true);

      const selected = await opened.deliveryService.resendFailedEmail([first.identifier]);
      assert.deepEqual(selected.sent, [first.identifier]);
      assert.deepEqual(selected.givenUp, []);
      assert.deepEqual(selected.stillWaiting.map((message) => message.identifier), [second.identifier]);
      assert.equal(sink.messages.some((message) => message.includes("First failure")), true);
      assert.equal(sink.messages.some((message) => message.includes("Second failure")), false);

      await assert.rejects(
        () => opened.deliveryService.resendFailedEmail(["missing-message"]),
        (error: unknown) => statusCodeOf(error) === 404
      );
      assert.equal((await opened.deliveryService.listFailedEmail()).length, 1);

      const rejected = await opened.deliveryService.resendFailedEmail([]);
      assert.deepEqual(rejected.sent, []);
      assert.deepEqual(rejected.givenUp, []);
      assert.equal(rejected.stillWaiting[0].identifier, second.identifier);
      assert.equal(rejected.stillWaiting[0].attempts, 2);
      assert.match(rejected.stillWaiting[0].lastError, /still down/);

      const stored = await readJson<{ attempts: number }>(path.join(queueDirectory, `${second.identifier}.json`));
      stored.attempts = 7;
      await writeJson(path.join(queueDirectory, `${second.identifier}.json`), stored);
      const returned = await opened.deliveryService.resendFailedEmail([second.identifier]);
      assert.deepEqual(returned.sent, []);
      assert.deepEqual(returned.givenUp, [second.identifier]);
      assert.deepEqual(returned.stillWaiting, []);
      const inbox = await opened.messageRepository.listMessages("ada@acme.test", "inbox");
      assert.equal(inbox.some((message) => message.subject === "Delivery failed" && (message.snippet || "").includes("still down")), true);
      const events = await opened.activityLogger.query({ protocol: "", result: ActivityResult.Failed, search: "Second failure", limit: 10 });
      assert.equal(events.some((event) => event.result === ActivityResult.Failed && event.subject === "Second failure"), true);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("covers an empty queue, list order, a missing subject, duplicates, and a mixed selection", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve(domain) {
          if (domain === "blocked.example") {
            throw new Error("still down");
          }
          return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
        }
      });
      await setupAdministrator(opened.accountRepository);
      assert.deepEqual(await opened.deliveryService.listFailedEmail(), []);
      assert.deepEqual(await opened.deliveryService.resendFailedEmail([]), { sent: [], givenUp: [], stillWaiting: [] });

      const queueDirectory = path.join(storageDirectory, "outbound-queue");
      const sooner = queuedFailure("sooner000000000001", "soon@example.test", "", new Date(Date.now() + 60 * 1000).toISOString());
      const later = queuedFailure(
        "later0000000000001",
        "later@example.test, copy@example.test",
        "Later failure",
        new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
      );
      const blocked = queuedFailure("blocked00000000001", "held@blocked.example", "Blocked failure");
      await writeJson(path.join(queueDirectory, `${later.identifier}.json`), later);
      await writeJson(path.join(queueDirectory, `${sooner.identifier}.json`), sooner);
      await writeJson(path.join(queueDirectory, `${blocked.identifier}.json`), blocked);

      const listed = await opened.deliveryService.listFailedEmail();
      assert.deepEqual(listed.map((message) => message.identifier), [sooner.identifier, blocked.identifier, later.identifier]);
      assert.equal(listed[0].subject, "(no subject)");
      assert.deepEqual(listed[2].recipientAddresses, ["later@example.test", "copy@example.test"]);
      assert.equal(JSON.stringify(listed).includes("rawEncoded"), false);

      await assert.rejects(
        () => opened.deliveryService.resendFailedEmail([sooner.identifier, "missing-message"]),
        (error: unknown) => statusCodeOf(error) === 404
      );
      assert.equal(sink.messages.length, 0);
      assert.equal((await opened.deliveryService.listFailedEmail()).length, 3);

      const duplicated = await opened.deliveryService.resendFailedEmail([`  ${sooner.identifier}  `, sooner.identifier]);
      assert.deepEqual(duplicated.sent, [sooner.identifier]);
      assert.equal(sink.messages.filter((message) => message.includes("Please retry")).length, 1);
      const accepted = await opened.activityLogger.query({ protocol: MailProtocol.Web, result: ActivityResult.Accepted, search: "(no subject)", limit: 10 });
      assert.equal(accepted.some((event) => event.subject === "(no subject)" && event.recipientAddresses.includes("soon@example.test")), true);

      const mixed = await opened.deliveryService.resendFailedEmail([later.identifier, blocked.identifier]);
      assert.deepEqual(mixed.sent, [later.identifier]);
      assert.deepEqual(mixed.givenUp, []);
      assert.equal(mixed.stillWaiting.length, 1);
      assert.equal(mixed.stillWaiting[0].identifier, blocked.identifier);
      assert.equal(mixed.stillWaiting[0].attempts, 2);
      assert.equal(Date.parse(mixed.stillWaiting[0].nextAttemptAt) > Date.now(), true);
      assert.equal(sink.messages.some((message) => message.includes("Later failure")), true);
      assert.equal(sink.messages.some((message) => message.includes("Blocked failure")), false);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("stores outside mail before the remote server answers", async () => {
    const storageDirectory = await createTemporaryStorage();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const opened = await openDelivery(storageDirectory, {
        async resolve() {
          await gate;
          throw new Error("The remote mail server timed out");
        }
      });
      await setupAdministrator(opened.accountRepository);
      const started = Date.now();
      const result = await opened.deliveryService.deliver({
        ...deliveryRequest("ada@acme.test", ["person@example.test"], "Do not wait"),
        authenticatedAddress: "ada@acme.test",
        acceptExternalImmediately: true
      });
      assert.ok(Date.now() - started < 1000);
      assert.deepEqual(result.queuedRecipients, ["person@example.test"]);
      assert.equal(result.warning, "");
      const listed = await opened.deliveryService.listFailedEmail();
      assert.equal(listed.length, 1);
      assert.equal(listed[0].lastError, "The message is waiting to be sent.");
      release();
      const finished = Date.now();
      while (Date.now() - finished < 2000) {
        const waiting = await opened.deliveryService.listFailedEmail();
        if (waiting[0]?.lastError.includes("timed out")) {
          assert.equal(waiting.length, 1);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail("The failed message did not stay queued for another attempt");
    } finally {
      release();
      await removeTemporaryStorage(storageDirectory);
    }
  });
});