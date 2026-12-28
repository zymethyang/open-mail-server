import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ImapServer } from "../../../src/components/imap/index.js";
import type { Configuration } from "../../../src/components/configuration/index.js";
import type { ServerCertificate } from "../../../src/components/certificate/index.js";
import type { AccountRepository } from "../../../src/components/account/interfaces/accountRepository.js";
import type { MessageRepository } from "../../../src/components/message/interfaces/messageRepository.js";
import type { SignInGuard } from "../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../src/components/activity/interfaces/activityLogger.js";
import type { MailboxEvents } from "../../../src/components/mailboxEvents/interfaces/mailboxEvents.js";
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
    verifyCredentials: async () => null,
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
  return {
    ensureMailbox: async () => {},
    mailboxState: async () => ({ validity: 0, nextUniqueIdentifier: 1, folders: [], subscriptions: [] }),
    listFolders: async () => [],
    listMessages: async () => [],
    countMessages: async () => ({ total: 0, unseen: 0 }),
    mailboxSize: async () => 0,
    readMessage: async () => { throw new Error("Not implemented"); },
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

function createMockMailboxEvents(): MailboxEvents {
  return {
    subscribe: () => () => {},
    publish: () => {}
  };
}

describe("IMAP protocol handling", () => {
  it("sends greeting with CAPABILITY response", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      const greeting = await readResponse(socket);
      assert.match(greeting, /\* OK \[CAPABILITY/);
      assert.match(greeting, /IMAP4rev1/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects LOGIN when not secure", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 LOGIN user@example.test correct\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /A001 NO Sign in requires TLS/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("rejects commands before authentication", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 SELECT INBOX\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /A001 NO Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles CAPABILITY command", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 CAPABILITY\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /\* CAPABILITY/);
      assert.match(response, /A001 OK CAPABILITY completed/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles NOOP command", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 NOOP\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /A001 OK NOOP completed/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles LOGOUT command", async () => {
    const server = new ImapServer({
      configuration: createMockConfiguration(),
      port: 0,
      secure: false,
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });
    const { server: netServer, port } = await server.start();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 LOGOUT\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /A001 OK LOGOUT completed/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });
});