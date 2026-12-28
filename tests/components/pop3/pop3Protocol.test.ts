import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Pop3Server } from "../../../src/components/pop3/index.js";
import type { Configuration } from "../../../src/components/configuration/index.js";
import type { ServerCertificate } from "../../../src/components/certificate/index.js";
import type { AccountRepository } from "../../../src/components/account/interfaces/accountRepository.js";
import type { MessageRepository } from "../../../src/components/message/interfaces/messageRepository.js";
import type { SignInGuard } from "../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../src/components/activity/interfaces/activityLogger.js";
import type { MessageRecord } from "../../../src/components/message/interfaces/mailTypes.js";
import { generateAuthoritySignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";
import { connectPlain, readResponse } from "../../support/protocolClient.js";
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

function createMockMessageRepository(): MessageRepository {
  const messages: MessageRecord[] = [
    {
      identifier: "msg-1",
      uniqueIdentifier: 1,
      folderName: "INBOX",
      fromName: "Alice",
      fromAddress: "alice@example.test",
      toAddresses: ["user@example.test"],
      copyAddresses: [],
      subject: "First message",
      text: "Hello from Alice",
      html: "",
      date: new Date().toISOString(),
      messageIdentifierHeader: "<msg-1@example.test>",
      inReplyTo: "",
      attachments: [],
      seen: false,
      answered: false,
      flagged: false,
      deleted: false,
      draft: false,
      rawEncoded: "From: alice@example.test\r\nTo: user@example.test\r\nSubject: First message\r\n\r\nHello from Alice\r\n",
      rawSize: 100,
      keywords: [],
      snippet: "Hello from Alice"
    },
    {
      identifier: "msg-2",
      uniqueIdentifier: 2,
      folderName: "INBOX",
      fromName: "Bob",
      fromAddress: "bob@example.test",
      toAddresses: ["user@example.test"],
      copyAddresses: [],
      subject: "Second message",
      text: "Hello from Bob",
      html: "",
      date: new Date().toISOString(),
      messageIdentifierHeader: "<msg-2@example.test>",
      inReplyTo: "",
      attachments: [],
      seen: false,
      answered: false,
      flagged: false,
      deleted: false,
      draft: false,
      rawEncoded: "From: bob@example.test\r\nTo: user@example.test\r\nSubject: Second message\r\n\r\nHello from Bob\r\n",
      rawSize: 150,
      keywords: [],
      snippet: "Hello from Bob"
    }
  ];

  return {
    ensureMailbox: async () => {},
    mailboxState: async () => ({
      validity: 0,
      nextUniqueIdentifier: 3,
      folders: [],
      subscriptions: []
    }),
    listFolders: async () => [],
    listMessages: async () => [...messages],
    countMessages: async () => ({ total: messages.length, unseen: 0 }),
    mailboxSize: async () => 250,
    readMessage: async (_address: string, _folder: string, identifier: string) => {
      const found = messages.find((m) => m.identifier === identifier);
      if (!found) throw new Error("Not found");
      return found;
    },
    appendMessage: async () => { throw new Error("Not implemented"); },
    updateMessage: async () => { throw new Error("Not implemented"); },
    removeMessages: async () => {},
    moveMessage: async () => { throw new Error("Not implemented"); },
    createFolder: async () => { throw new Error("Not implemented"); },
    deleteFolder: async () => { throw new Error("Not implemented"); },
    renameFolder: async () => { throw new Error("Not implemented"); },
    setSubscription: async () => {}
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

describe("POP3 protocol handling", () => {
  it("sends a greeting on connection", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      const greeting = await readResponse(socket);
      assert.match(greeting, /^\+OK Open Mail Server POP3 ready/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("CAPA shows STLS when not secure", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("CAPA\r\n");
      const capabilities = await readResponse(socket, { dotTerminated: true });
      assert.match(capabilities, /^\+OK Capability list follows/);
      assert.ok(capabilities.includes("TOP"));
      assert.ok(capabilities.includes("STLS"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects STAT before authentication", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("STAT\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects LIST before authentication", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("LIST\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects RETR before authentication", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("RETR 1\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles QUIT command", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("QUIT\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^\+OK Goodbye/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects USER when not secure", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("USER user@example.test\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in requires TLS/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects AUTH when not secure", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("AUTH PLAIN test\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Authentication is not available/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects unknown commands", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("BOGUS\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles NOOP before auth (requires sign in)", async () => {
    const server = new Pop3Server({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("NOOP\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });
});