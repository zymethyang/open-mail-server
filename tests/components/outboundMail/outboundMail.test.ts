import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";
import { deliverToExchange } from "../../../src/components/outboundMail/index.js";
import type { MailExchange } from "../../../src/components/mailExchange/interfaces/mailExchange.js";
import type { OutboundDelivery, SubmissionRelay } from "../../../src/components/outboundMail/interfaces/outboundDelivery.js";
import { startSmtpSink } from "../../support/smtpSink.js";
import { closeServer } from "../../support/closeServer.js";

function makeExchange(port: number): MailExchange {
  return { host: "127.0.0.1", port };
}

function makeDelivery(overrides: Partial<OutboundDelivery> = {}): OutboundDelivery {
  return {
    serverDomain: "sender.example.test",
    senderAddress: "sender@example.test",
    recipientAddresses: ["recipient@example.test"],
    rawMessage: Buffer.from("From: sender@example.test\r\nTo: recipient@example.test\r\n\r\nHello World\r\n", "utf8"),
    ...overrides
  };
}

describe("outboundMail delivery", () => {
  const plainRelay: SubmissionRelay = {
    username: "",
    password: "",
    security: "plain" as any
  };

  it("delivers a message to an SMTP sink", async () => {
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      await deliverToExchange(makeExchange(sink.port), makeDelivery(), plainRelay);
      assert.equal(sink.messages.length, 1);
      assert.ok(sink.messages[0].includes("Hello World"));
      assert.equal(sink.envelopeSenders.length, 1);
      assert.ok(sink.envelopeSenders[0].includes("sender@example.test"));
      assert.equal(sink.envelopeRecipients.length, 1);
      assert.ok(sink.envelopeRecipients[0].includes("recipient@example.test"));
    } finally {
      await sink.stop();
    }
  });

  it("dot-stuffs messages that contain lines starting with a period", async () => {
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      const rawMessage = Buffer.from(
        "From: sender@example.test\r\nTo: recipient@example.test\r\n\r\n.secret line\r\nnormal line\r\n",
        "utf8"
      );
      await deliverToExchange(makeExchange(sink.port), makeDelivery({ rawMessage }), plainRelay);
      assert.equal(sink.messages.length, 1);
      // The SMTP sink receives the de-stuffed version (it strips the leading dot)
      assert.ok(sink.messages[0].includes(".secret line"));
    } finally {
      await sink.stop();
    }
  });

  it("delivers to multiple recipients", async () => {
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      await deliverToExchange(
        makeExchange(sink.port),
        makeDelivery({ recipientAddresses: ["a@example.test", "b@example.test", "c@example.test"] }),
        plainRelay
      );
      assert.equal(sink.messages.length, 1);
      assert.equal(sink.envelopeRecipients.length, 3);
    } finally {
      await sink.stop();
    }
  });

  it("delivers with an empty sender address for bounce messages", async () => {
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      await deliverToExchange(
        makeExchange(sink.port),
        makeDelivery({ senderAddress: "" }),
        plainRelay
      );
      assert.equal(sink.messages.length, 1);
      assert.ok(sink.envelopeSenders[0].includes("<>"));
    } finally {
      await sink.stop();
    }
  });

  it("authenticates with AUTH PLAIN when relay credentials are provided", async () => {
    const sink = await startSmtpSink({ offerTransportSecurity: false });
    try {
      const relay: SubmissionRelay = {
        username: "relay@example.test",
        password: "secret",
        security: "plain" as any
      };
      await deliverToExchange(makeExchange(sink.port), makeDelivery(), relay);
      assert.equal(sink.messages.length, 1);
    } finally {
      await sink.stop();
    }
  });

  it("throws when the SMTP sink refuses the greeting", async () => {
    const server = net.createServer((socket) => {
      socket.end("554 Sorry, go away\r\n");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as net.AddressInfo;
    try {
      await assert.rejects(
        () => deliverToExchange(makeExchange(address.port), makeDelivery(), plainRelay)
      );
    } finally {
      await closeServer(server);
    }
  });
});