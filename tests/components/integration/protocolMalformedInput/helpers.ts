import net from "node:net";
import { SmtpServer } from "../../../../src/components/smtp/index.js";
import { ImapServer } from "../../../../src/components/imap/index.js";
import { Pop3Server } from "../../../../src/components/pop3/index.js";
import type { SmtpEndpoint } from "../../../../src/components/smtp/interfaces/smtpEndpoint.js";
import type { Configuration } from "../../../../src/components/configuration/index.js";
import type { ServerCertificate } from "../../../../src/components/certificate/index.js";
import type { AccountRepository } from "../../../../src/components/account/interfaces/accountRepository.js";
import type { DeliveryService } from "../../../../src/components/delivery/interfaces/delivery.js";
import type { SignInGuard } from "../../../../src/components/signIn/interfaces/signInGuard.js";
import type { ActivityLogger } from "../../../../src/components/activity/interfaces/activityLogger.js";
import type { MessageRepository } from "../../../../src/components/message/interfaces/messageRepository.js";
import type { MailboxEvents } from "../../../../src/components/mailboxEvents/interfaces/mailboxEvents.js";
import { generateAuthoritySignedCertificate } from "../../../../src/components/certificate/utils/selfSignedCertificate.js";

export function createMockCertificate(): ServerCertificate {
  const cert = generateAuthoritySignedCertificate(["127.0.0.1", "localhost"]);
  return { privateKey: cert.privateKey, certificate: cert.certificate };
}

export function createMockConfiguration(): Configuration {
  return { host: "127.0.0.1", maximumMessageBytes: 1024 * 1024 } as any;
}

export function createMockAccountRepository(): AccountRepository {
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

export function createMockDeliveryService(): DeliveryService {
  return {
    deliver: async () => ({ localRecipients: [], externalRecipients: [], queuedRecipients: [], warning: "" }),
    processQueue: async () => {},
    queuedCount: async () => 0,
    listFailedEmail: async () => [],
    resendFailedEmail: async () => ({ sent: [], givenUp: [], stillWaiting: [] })
  };
}

export function createMockSignInGuard(): SignInGuard {
  return { rejectionMessage: () => "", recordFailure: () => {}, recordSuccess: () => {} };
}

export function createMockActivityLogger(): ActivityLogger {
  return {
    record: async () => {},
    query: async () => [],
    dailyCounts: async () => [],
    attentionEvents: async () => [],
    acknowledgeAttention: async () => ""
  };
}

export function createMockMessageRepository(): MessageRepository {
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

export function createMockMailboxEvents(): MailboxEvents {
  return { subscribe: () => () => {}, publish: () => {} };
}

export function closeServer(server: net.Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

export async function startSmtpServer() {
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
  return await server.start();
}

export async function startImapServer() {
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
  return await server.start();
}

export async function startPop3Server() {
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
  return await server.start();
}