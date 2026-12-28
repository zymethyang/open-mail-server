import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SmtpServer } from "../../../src/components/smtp/index.js";
import type { SmtpEndpoint } from "../../../src/components/smtp/interfaces/smtpEndpoint.js";
import type { Configuration } from "../../../src/components/configuration/index.js";
import type { ServerCertificate } from "../../../src/components/certificate/index.js";
import type { AccountRepository } from "../../../src/components/account/interfaces/accountRepository.js";
import type { DeliveryService } from "../../../src/components/delivery/interfaces/delivery.js";
import type { SignInGuard } from "../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../src/components/activity/interfaces/activityLogger.js";
import { generateAuthoritySignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";
import { readResponse, connectPlain } from "../../support/protocolClient.js";
import { closeServer } from "../../support/closeServer.js";

function createMockCertificate(): ServerCertificate {
  const cert = generateAuthoritySignedCertificate(["127.0.0.1", "localhost"]);
  return {
    privateKey: cert.privateKey,
    certificate: cert.certificate
  };
}

function createMockConfiguration(): Configuration {
  return {
    host: "127.0.0.1",
    maximumMessageBytes: 1024 * 1024
  } as any;
}

function createMockAccountRepository(): AccountRepository {
  return {
    listAccounts: async () => [],
    hasAccounts: async () => false,
    findAccount: async () => null,
    exists: async () => false,
    verifyCredentials: async (address: string, _password: string) => {
      if (address === "user@example.test" && _password === "correct") {
        return {
          address: "user@example.test",
          displayName: "Test User",
          role: "member" as any,
          createdAt: new Date().toISOString(),
          disabled: false,
          oneTimePasswordEnabled: false
        };
      }
      return null;
    },
    createAccount: async () => { throw new Error("Not implemented"); },
    replacePassword: async () => { throw new Error("Not implemented"); },
    setDisabled: async () => { throw new Error("Not implemented"); },
    storePendingOneTimePassword: async () => {},
    confirmOneTimePassword: async () => null,
    oneTimePasswordMatches: async () => false,
    clearOneTimePassword: async () => { throw new Error("Not implemented"); }
  };
}

function createMockDeliveryService(): DeliveryService {
  return {
    deliver: async () => ({
      localRecipients: [],
      externalRecipients: [],
      queuedRecipients: [],
      warning: ""
    }),
    processQueue: async () => {},
    queuedCount: async () => 0,
    listFailedEmail: async () => [],
    resendFailedEmail: async () => ({ sent: [], givenUp: [], stillWaiting: [] })
  };
}

function createMockSignInGuard(): SignInGuard {
  return {
    rejectionMessage: () => "",
    recordFailure: () => {},
    recordSuccess: () => {}
  };
}

function createMockActivityLogger(): ActivityLogger {
  return {
    record: async () => {},
    query: async () => [],
    dailyCounts: async () => [],
    attentionEvents: async () => [],
    acknowledgeAttention: async () => ""
  };
}

describe("SMTP protocol handling", () => {
  it("sends a greeting and accepts EHLO", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      const greeting = await readResponse(socket);
      assert.match(greeting, /^220 smtp\.example\.test ESMTP Open Mail Server ready/);
      socket.write("EHLO client.example.test\r\n");
      const capabilities = await readResponse(socket);
      assert.match(capabilities, /^250-smtp\.example\.test/);
      assert.ok(capabilities.includes("PIPELINING"));
      assert.ok(capabilities.includes("8BITMIME"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects MAIL before EHLO", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^503 5\.5\.1 Say EHLO first/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects RCPT before MAIL", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("RCPT TO:<recipient@example.test>\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^503 5\.5\.1 Say MAIL first/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects DATA before RCPT", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      await readResponse(socket);
      socket.write("DATA\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^503 5\.5\.1 Say RCPT first/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("accepts a complete MAIL/RCPT/DATA sequence", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      const mailResponse = await readResponse(socket);
      assert.match(mailResponse, /^250 2\.1\.0 Sender accepted/);
      socket.write("RCPT TO:<recipient@example.test>\r\n");
      const rcptResponse = await readResponse(socket);
      assert.match(rcptResponse, /^250 2\.1\.5 Recipient accepted/);
      socket.write("DATA\r\n");
      const dataResponse = await readResponse(socket);
      assert.match(dataResponse, /^354 End the message/);
      socket.write("Hello World\r\n.\r\n");
      const finalResponse = await readResponse(socket);
      assert.match(finalResponse, /^250 2\.0\.0 Message accepted/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles QUIT command", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("QUIT\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^221 2\.0\.0 Open Mail Server closing/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles RSET command to reset transaction", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      await readResponse(socket);
      socket.write("RSET\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^250 2\.0\.0 Reset/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects AUTH when not secure", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("AUTH PLAIN dXNlcjpwYXNz\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^530 5\.7\.0 Authentication requires TLS/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects HELO without a domain name", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^501 5\.5\.4 Domain name required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("returns 500 for unrecognized commands", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("BOGUS\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^500 5\.5\.2 Command not recognized/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects invalid sender address", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<not-an-email>\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^501 5\.1\.7 Sender address is invalid/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects invalid recipient address", async () => {
    const endpoint: SmtpEndpoint = { port: 0, secure: false, requireAuthentication: false };
    const server = new SmtpServer({
      configuration: createMockConfiguration(),
      endpoint,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      deliveryService: createMockDeliveryService(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      serverName: async () => "smtp.example.test"
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      await readResponse(socket);
      socket.write("RCPT TO:<not-an-email>\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^550 5\.1\.1 Recipient rejected/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });
});