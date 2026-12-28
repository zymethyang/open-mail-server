import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";
import type { MailAuthenticationLookup } from "../../../src/components/mailAuthentication/interfaces/mailAuthenticationLookup.js";
import { signWithDomainKey } from "../../../src/components/domainKey/index.js";
import { MailProtocol } from "../../../src/components/protocol/enums/mailProtocol.js";
import { createTemporaryStorage, removeTemporaryStorage, startSmtpSink, openDelivery, deliveryRequest } from "./helpers.js";
import { statusCodeOf } from "../../support/statusCode.js";

describe("delivery service - DMARC policy", { concurrency: 1 }, () => {
  it("follows the sender DMARC policy for mail that is not signed in", async () => {
    const storageDirectory = await createTemporaryStorage();
    const sink = await startSmtpSink();
    const generated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privateKey = generated.privateKey.export({ type: "pkcs8", format: "pem" });
    if (typeof privateKey !== "string") {
      throw new Error("The test key could not be created");
    }
    const publicKeyBody = generated.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const lookup: MailAuthenticationLookup = {
      async resolveText(name) {
        if (name === "_dmarc.reject.test") {
          return ["v=DMARC1; p=reject"];
        }
        if (name === "_dmarc.quarantine.test") {
          return ["v=DMARC1; p=quarantine"];
        }
        if (name === "_dmarc.none.test") {
          return ["v=DMARC1; p=none"];
        }
        if (name === "_dmarc.signed.test" || name === "_dmarc.spf.test") {
          return ["v=DMARC1; p=reject"];
        }
        if (name === "mail._domainkey.signed.test") {
          return [`v=DKIM1; k=rsa; p=${publicKeyBody}`];
        }
        if (name === "spf.test") {
          return ["v=spf1 ip4:203.0.113.8 -all"];
        }
        if (name.includes("temperror.test")) {
          throw Object.assign(new Error("timed out"), { code: "ETIMEOUT" });
        }
        return [];
      },
      async resolveAddresses() {
        return [];
      },
      async resolveMailExchanges() {
        return [];
      }
    };
    try {
      const opened = await openDelivery(
        storageDirectory,
        {
          async resolve() {
            return [{ host: "127.0.0.1", port: sink.port, trustedCertificate: sink.trustedCertificate }];
          }
        },
        "acme.test",
        undefined,
        lookup
      );
      await opened.accountRepository.createAccount({
        address: "bea@acme.test",
        displayName: "Bea Member",
        password: "member-horse",
        role: AccountRole.Member,
        domain: "acme.test"
      });
      await assert.rejects(
        () => opened.deliveryService.deliver(deliveryRequest("ada@reject.test", ["bea@acme.test"], "Rejected")),
        (error: unknown) => statusCodeOf(error) === 550 && (error as Error).message.includes("Rejected by the sender DMARC policy")
      );
      assert.equal((await opened.messageRepository.listMessages("bea@acme.test", "inbox")).length, 0);

      const quarantined = await opened.deliveryService.deliver(deliveryRequest("ada@quarantine.test", ["bea@acme.test"], "Held"));
      assert.deepEqual(quarantined.localRecipients, ["bea@acme.test"]);
      assert.equal((await opened.messageRepository.listMessages("bea@acme.test", "junk")).length, 1);
      assert.equal((await opened.messageRepository.listMessages("bea@acme.test", "inbox")).length, 0);

      await opened.deliveryService.deliver(deliveryRequest("ada@none.test", ["bea@acme.test"], "Published none"));
      await opened.deliveryService.deliver({
        ...deliveryRequest("ada@spf.test", ["bea@acme.test"], "Aligned sender"),
        remoteAddress: "203.0.113.8"
      });
      const signed = signWithDomainKey(
        Buffer.from("From: ada@signed.test\r\nTo: bea@acme.test\r\nSubject: Signed\r\n\r\nSigned body\r\n"),
        "signed.test",
        privateKey
      );
      await opened.deliveryService.deliver({
        fromAddress: "ada@signed.test",
        recipientAddresses: ["bea@acme.test"],
        rawBuffer: signed,
        authenticatedAddress: "",
        remoteAddress: "198.51.100.20",
        protocol: MailProtocol.Smtp
      });
      await assert.rejects(
        () => opened.deliveryService.deliver(deliveryRequest("ada@temperror.test", ["bea@acme.test"], "Lookup could not be checked")),
        (error: unknown) => statusCodeOf(error) === 451 && (error as Error).message.includes("could not be checked")
      );
      const inbox = await opened.messageRepository.listMessages("bea@acme.test", "inbox");
      assert.equal(inbox.filter((message) => (message.snippet || "").includes("Published none")).length, 1);
      assert.equal(inbox.filter((message) => (message.snippet || "").includes("Aligned sender")).length, 1);
      assert.equal(inbox.filter((message) => (message.snippet || "").includes("Signed body")).length, 1);
      assert.equal(inbox.filter((message) => (message.snippet || "").includes("Lookup could not be checked")).length, 0);
    } finally {
      await sink.stop();
      await removeTemporaryStorage(storageDirectory);
    }
  });
});