import { readdir } from "node:fs/promises";
import path from "node:path";
import { AccountRole } from "../../../src/components/account/enums/accountRole.js";
import { ActivityLogger } from "../../../src/components/activity/index.js";
import { DeliveryService } from "../../../src/components/delivery/index.js";
import type { DeliveryService as DeliveryServiceContract } from "../../../src/components/delivery/interfaces/delivery.js";
import { readJson, writeJson } from "../../../src/components/jsonFile/index.js";
import type { MailAuthenticationLookup } from "../../../src/components/mailAuthentication/interfaces/mailAuthenticationLookup.js";
import type { MailExchangeResolver } from "../../../src/components/mailExchange/interfaces/mailExchange.js";
import { MailboxEvents } from "../../../src/components/mailboxEvents/index.js";
import { MessageRepository } from "../../../src/components/message/index.js";
import { MailProtocol } from "../../../src/components/protocol/enums/mailProtocol.js";
import { AccountRepository } from "../../../src/components/account/index.js";
import { openSecureStorage } from "../../../src/components/secureStorage/index.js";
import { RelaySecurity } from "../../../src/components/settings/enums/relaySecurity.js";
import type { MailRelaySettings } from "../../../src/components/settings/interfaces/settings.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import { startSmtpSink, type SmtpSink } from "../../support/smtpSink.js";

export interface OpenedDelivery {
  accountRepository: AccountRepository;
  messageRepository: MessageRepository;
  activityLogger: ActivityLogger;
  deliveryService: DeliveryServiceContract;
}

export async function openDelivery(
  storageDirectory: string,
  mailExchangeResolver: MailExchangeResolver,
  domain = "acme.test",
  relay?: MailRelaySettings,
  mailAuthenticationLookup?: MailAuthenticationLookup
): Promise<OpenedDelivery> {
  const accountRepository = new AccountRepository(storageDirectory);
  const messageRepository = new MessageRepository(storageDirectory, new MailboxEvents());
  const activityLogger = new ActivityLogger(storageDirectory);
  const deliveryService: DeliveryServiceContract = new DeliveryService({
    storageDirectory,
    accountRepository,
    messageRepository,
    activityLogger,
    mailExchangeResolver,
    serverDomain: async () => domain,
    announceName: async () => domain || "localhost",
    readRelay: async () =>
      relay || {
        enabled: false,
        host: "",
        port: 587,
        username: "",
        password: "",
        security: RelaySecurity.StartTls
      },
    mailAuthenticationLookup
  });
  return { accountRepository, messageRepository, activityLogger, deliveryService };
}

export function deliveryRequest(fromAddress: string, recipientAddresses: string[], text = "Hello") {
  return {
    fromAddress,
    recipientAddresses,
    rawBuffer: Buffer.from(`From: ${fromAddress}\r\nTo: ${recipientAddresses[0] || fromAddress}\r\nSubject: Delivery\r\n\r\n${text}\r\n`),
    authenticatedAddress: "",
    remoteAddress: "127.0.0.1",
    protocol: MailProtocol.Smtp
  };
}

export function queuedFailure(identifier: string, recipient: string, subject: string, nextAttemptAt = "", attempts = 1) {
  const subjectHeader = subject ? `Subject: ${subject}\r\n` : "";
  return {
    identifier,
    serverDomain: "acme.test",
    senderAddress: "ada@acme.test",
    authenticatedAddress: "ada@acme.test",
    recipientAddresses: recipient.includes(",") ? recipient.split(",").map((address) => address.trim()) : [recipient],
    rawEncoded: Buffer.from(`From: ada@acme.test\r\nTo: ${recipient}\r\n${subjectHeader}\r\nPlease retry\r\n`).toString("base64"),
    attempts,
    nextAttemptAt: nextAttemptAt || new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    lastError: "The other mail server is down"
  };
}

export async function listJson(directory: string): Promise<string[]> {
  try {
    return (await readdir(directory)).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function setupAdministrator(accountRepository: AccountRepository): Promise<void> {
  await accountRepository.createAccount({
    address: "ada@acme.test",
    displayName: "Ada Admin",
    password: "correct-horse",
    role: AccountRole.Administrator,
    domain: "acme.test"
  });
}

export { createTemporaryStorage, removeTemporaryStorage, startSmtpSink, readJson, writeJson, openSecureStorage };
export type { SmtpSink };
export { path };