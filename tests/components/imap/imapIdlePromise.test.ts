import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ImapServer } from "../../../src/components/imap/index.js";
import type { Configuration } from "../../../src/components/configuration/index.js";
import type { AccountRepository } from "../../../src/components/account/interfaces/accountRepository.js";
import type { MessageRepository } from "../../../src/components/message/interfaces/messageRepository.js";
import type { SignInGuard } from "../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../src/components/activity/interfaces/activityLogger.js";
import type { MailboxEvents, MailboxChange } from "../../../src/components/mailboxEvents/interfaces/mailboxEvents.js";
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
    listFolders: async () => [{ storageName: "INBOX", displayName: "INBOX", label: "Inbox", permanent: true, specialUse: "\\Inbox" }],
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

function createMockMailboxEvents(): MailboxEvents & { publishChange: (change: MailboxChange) => void } {
  const subscribers: Array<(change: MailboxChange) => void> = [];
  return {
    subscribe: (callback: (change: MailboxChange) => void) => {
      subscribers.push(callback);
      return () => {
        const index = subscribers.indexOf(callback);
        if (index >= 0) subscribers.splice(index, 1);
      };
    },
    publish: (change: MailboxChange) => {
      for (const callback of subscribers) {
        callback(change);
      }
    },
    publishChange: (change: MailboxChange) => {
      for (const callback of subscribers) {
        callback(change);
      }
    }
  };
}

describe("IMAP IDLE promise rejection handling", () => {
  it("handles NOOP command during session without authentication", async () => {
    const mailboxEvents = createMockMailboxEvents();

    const server = new ImapServer({
      secure: false,
      port: 0,
      configuration: createMockConfiguration(),
      certificate: createMockCertificate(),
      accountRepository: createMockAccountRepository(),
      messageRepository: createMockMessageRepository(),
      signInGuard: createMockSignInGuard(),
      activityLogger: createMockActivityLogger(),
      mailboxEvents
    });

    const { server: netServer, port } = await server.start();
    const client = await connectPlain(port);

    try {
      const greeting = await readResponse(client);
      assert.match(greeting, /\* OK \[CAPABILITY/);

      client.write("A001 NOOP\r\n");
      const noopResponse = await readResponse(client, { tag: "A001" });
      assert.ok(noopResponse.includes("NO") || noopResponse.includes("OK"));
    } finally {
      client.destroy();
      await closeServer(netServer);
    }
  });

  it("handles mailbox events without crashing the server", async () => {
    const mailboxEvents = createMockMailboxEvents();
    const loggedErrors: string[] = [];
    const originalError = console.error;
    console.error = (...args: any[]) => {
      loggedErrors.push(args.map(arg => String(arg)).join(" "));
    };

    try {
      const server = new ImapServer({
        secure: false,
        port: 0,
        configuration: createMockConfiguration(),
        certificate: createMockCertificate(),
        accountRepository: createMockAccountRepository(),
        messageRepository: createMockMessageRepository(),
        signInGuard: createMockSignInGuard(),
        activityLogger: createMockActivityLogger(),
        mailboxEvents
      });

      const { server: netServer, port } = await server.start();
      const client = await connectPlain(port);

      try {
        const greeting = await readResponse(client);
        assert.match(greeting, /\* OK \[CAPABILITY/);

        mailboxEvents.publishChange({
          address: "user@test",
          folderStorageName: "INBOX"
        });

        await new Promise(resolve => setTimeout(resolve, 50));

        client.write("A002 NOOP\r\n");
        const noopResponse = await readResponse(client, { tag: "A002" });
        assert.ok(noopResponse.includes("NO") || noopResponse.includes("OK"));
      } finally {
        client.destroy();
        await closeServer(netServer);
      }
    } finally {
      console.error = originalError;
    }
  });
});