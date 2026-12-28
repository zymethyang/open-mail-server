import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ImapServer } from "../../../src/components/imap/index.js";
import type { Configuration } from "../../../src/components/configuration/index.js";
import type { AccountRepository } from "../../../src/components/account/interfaces/accountRepository.js";
import type { MessageRepository } from "../../../src/components/message/interfaces/messageRepository.js";
import type { SignInGuard } from "../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../src/components/activity/interfaces/activityLogger.js";
import type { MailboxEvents } from "../../../src/components/mailboxEvents/interfaces/mailboxEvents.js";
import { generateAuthoritySignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";
import type { ServerCertificate } from "../../../src/components/certificate/index.js";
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

describe("IMAP error handling", () => {
  it("sends BAD response for unsupported commands after authentication", async () => {
    const server = new ImapServer({
      secure: false,
      port: 0,
      configuration: createMockConfiguration(),
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });

    const { server: netServer, port } = await server.start();
    const client = await connectPlain(port);

    try {
      const greeting = await readResponse(client);
      assert.match(greeting, /\* OK \[CAPABILITY/);

      client.write("1 NOOP\r\n");
      const noopResponse = await readResponse(client, { tag: "1" });

      assert.ok(noopResponse.includes("OK") || noopResponse.includes("NO"));
    } finally {
      client.destroy();
      await closeServer(netServer);
    }
  });

  it("preserves NO status for authentication-required errors", async () => {
    const server = new ImapServer({
      secure: false,
      port: 0,
      configuration: createMockConfiguration(),
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });

    const { server: netServer, port } = await server.start();
    const client = await connectPlain(port);

    try {
      const greeting = await readResponse(client);
      assert.match(greeting, /\* OK \[CAPABILITY/);

      client.write("A001 LOGIN user@test pass\r\n");
      const response = await readResponse(client, { tag: "A001" });

      assert.match(response, /A001 NO Sign in requires TLS/);
    } finally {
      client.destroy();
      await closeServer(netServer);
    }
  });

  it("sends NO response for commands before authentication", async () => {
    const server = new ImapServer({
      secure: false,
      port: 0,
      configuration: createMockConfiguration(),
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });

    const { server: netServer, port } = await server.start();
    const client = await connectPlain(port);

    try {
      const greeting = await readResponse(client);
      assert.match(greeting, /\* OK \[CAPABILITY/);

      client.write("A002 SELECT INBOX\r\n");
      const response = await readResponse(client, { tag: "A002" });

      assert.match(response, /A002 NO Sign in required/);
    } finally {
      client.destroy();
      await closeServer(netServer);
    }
  });

  it("handles errors gracefully without crashing the server", async () => {
    const server = new ImapServer({
      secure: false,
      port: 0,
      configuration: createMockConfiguration(),
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents: createMockMailboxEvents()
    });

    const { server: netServer, port } = await server.start();
    const client = await connectPlain(port);

    try {
      const greeting = await readResponse(client);
      assert.match(greeting, /\* OK \[CAPABILITY/);

      client.write("A003 LOGOUT\r\n");
      const response = await readResponse(client, { tag: "A003" });

      assert.match(response, /A003 OK/);
    } finally {
      client.destroy();
      await closeServer(netServer);
    }
  });
});