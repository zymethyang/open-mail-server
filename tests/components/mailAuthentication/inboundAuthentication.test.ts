import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import type { MailAuthenticationLookup } from "../../../src/components/mailAuthentication/interfaces/mailAuthenticationLookup.js";
import { authenticateInboundMessage } from "../../../src/components/mailAuthentication/utils/inboundAuthentication.js";
import { InboundDisposition } from "../../../src/components/mailAuthentication/enums/inboundDisposition.js";
import { signWithDomainKey } from "../../../src/components/domainKey/index.js";

function createMockLookup(records: Record<string, string[]> = {}): MailAuthenticationLookup {
  return {
    async resolveText(name) {
      return records[name] || [];
    },
    async resolveAddresses() {
      return [];
    },
    async resolveMailExchanges() {
      return [];
    }
  };
}

function createMessageWithDkim(dkimDomain: string, _selector: string): { message: Buffer; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }) as string;
  const publicKeyBody = publicKeyPem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");

  const rawMessage = Buffer.from(
    `From: sender@${dkimDomain}\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody text\r\n`
  );
  const signedMessage = signWithDomainKey(rawMessage, dkimDomain, privateKeyPem);
  return { message: signedMessage, publicKey: publicKeyBody };
}

describe("authenticateInboundMessage()", () => {
  it("accepts message with no DMARC policy", async () => {
    const lookup = createMockLookup();
    const message = Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Accept);
    assert.match(result.detail, /No sender policy requested rejection/);
  });

  it("accepts message with DMARC p=reject when SPF passes and domain aligned", async () => {
    const lookup = createMockLookup({
      "_dmarc.example.test": ["v=DMARC1; p=reject; sp=reject"],
      "example.test": ["v=spf1 ip4:192.0.2.1 -all"]
    });
    const message = Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Accept);
    assert.match(result.detail, /The sender policy passed/);
  });

  it("rejects message with DMARC p=reject, SPF fail, no DKIM", async () => {
    const lookup = createMockLookup({
      "_dmarc.example.test": ["v=DMARC1; p=reject; sp=reject"],
      "example.test": ["v=spf1 ip4:203.0.113.0/24 -all"]
    });
    const message = Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Reject);
    assert.match(result.detail, /Rejected by the sender DMARC policy/);
  });

  it("quarantines message with DMARC p=quarantine, SPF fail, no DKIM", async () => {
    const lookup = createMockLookup({
      "_dmarc.example.test": ["v=DMARC1; p=quarantine; sp=quarantine"],
      "example.test": ["v=spf1 ip4:203.0.113.0/24 -all"]
    });
    const message = Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Quarantine);
    assert.match(result.detail, /Quarantined by the sender DMARC policy/);
  });

  it("accepts message with valid DKIM signature that passes", async () => {
    const { message, publicKey } = createMessageWithDkim("dkim.example.test", "mail");
    const lookup = createMockLookup({
      "_dmarc.dkim.example.test": ["v=DMARC1; p=reject; sp=reject"],
      "mail._domainkey.dkim.example.test": [`v=DKIM1; k=rsa; p=${publicKey}`],
      "dkim.example.test": ["v=spf1 ip4:203.0.113.0/24 -all"]
    });
    const result = await authenticateInboundMessage(message, "sender@dkim.example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Accept);
    assert.match(result.detail, /The sender policy passed/);
  });

  it("defers message when sender policy lookup returns temperror", async () => {
    const lookup: MailAuthenticationLookup = {
      async resolveText(name) {
        if (name.startsWith("_dmarc.")) {
          throw Object.assign(new Error("DNS timeout"), { code: "ETIMEOUT" });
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
    const message = Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Defer);
    assert.match(result.detail, /could not be checked/);
  });

  it("defers message when signature lookup returns temperror with p=reject", async () => {
    const lookup: MailAuthenticationLookup = {
      async resolveText(name) {
        if (name.startsWith("_dmarc.")) {
          return ["v=DMARC1; p=reject; sp=reject"];
        }
        if (name.includes("_domainkey.")) {
          throw Object.assign(new Error("DNS timeout"), { code: "ETIMEOUT" });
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
    const message = Buffer.from(
      "From: sender@example.test\r\nTo: recipient@example.test\r\nSubject: Test\r\nDKIM-Signature: v=1; d=example.test; s=mail; b=invalid\r\n\r\nBody\r\n"
    );
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Defer);
    assert.match(result.detail, /could not be checked/);
  });

  it("accepts message with empty from domain (no policy to check)", async () => {
    const lookup = createMockLookup();
    const message = Buffer.from("From: \r\nTo: recipient@example.test\r\nSubject: Test\r\n\r\nBody\r\n");
    const result = await authenticateInboundMessage(message, "sender@example.test", "192.0.2.1", lookup);
    assert.equal(result.disposition, InboundDisposition.Accept);
    assert.match(result.detail, /No sender policy requested rejection/);
  });
});