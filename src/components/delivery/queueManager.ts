import { randomBytes } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { readJson, writeJson } from "../jsonFile/index.js";
import { withLock } from "../jsonFile/utils/fileLock.js";
import type { QueuedDelivery } from "./interfaces/queuedDelivery.js";
import type { FailedEmail } from "./interfaces/delivery.js";
import type { DeliveryDependencies } from "./interfaces/delivery.js";
import { parseRawMessage, createRawMessage, createStoredMessage, createMessageIdentifier } from "../mime/index.js";
import { ActivityAction } from "../activity/enums/activityAction.js";
import { ActivityResult } from "../activity/enums/activityResult.js";
import { MailProtocol } from "../protocol/enums/mailProtocol.js";
import { oneLine } from "../text/index.js";
import { deliverToExchange, type SubmissionRelay } from "../outboundMail/index.js";
import { domainOf } from "../text/index.js";
import type { MailRelaySettings } from "../settings/interfaces/settings.js";

export interface QueueContext {
  queueDirectory: string;
  dependencies: DeliveryDependencies;
}

export function deliveryError(message: string, statusCode = 550): Error {
  return Object.assign(new Error(message), { statusCode });
}

function queuedFilePath(context: QueueContext, identifier: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(identifier)) {
    throw deliveryError("Failed email was not found", 404);
  }
  return path.join(context.queueDirectory, `${identifier}.json`);
}

export async function writeQueue(context: QueueContext, item: QueuedDelivery): Promise<void> {
  await writeJson(queuedFilePath(context, item.identifier), item);
}

function relayCredentials(relay: MailRelaySettings): SubmissionRelay | null {
  if (!relay.enabled || !relay.host) {
    return null;
  }
  return { username: relay.username, password: relay.password, security: relay.security };
}

export async function sendExternal(context: QueueContext, item: Omit<QueuedDelivery, "identifier" | "attempts" | "nextAttemptAt" | "lastError">): Promise<void> {
  const { dependencies } = context;
  const unsignedMessage = Buffer.from(item.rawEncoded, "base64");
  const rawMessage = dependencies.signOutgoingMessage ? await dependencies.signOutgoingMessage(unsignedMessage) : unsignedMessage;
  const settings = await dependencies.readRelay();
  const relay = relayCredentials(settings);
  if (relay) {
    await deliverToExchange(
      { host: settings.host, port: settings.port },
      {
        serverDomain: item.serverDomain,
        senderAddress: item.senderAddress,
        recipientAddresses: item.recipientAddresses,
        rawMessage
      },
      relay
    );
    return;
  }
  const grouped = new Map<string, string[]>();
  for (const recipient of item.recipientAddresses) {
    const host = domainOf(recipient);
    const current = grouped.get(host) || [];
    current.push(recipient);
    grouped.set(host, current);
  }
  for (const [domain, recipients] of grouped) {
    const exchanges = await dependencies.mailExchangeResolver.resolve(domain);
    let lastError = "No mail server accepted the message";
    let delivered = false;
    for (const exchange of exchanges) {
      try {
        await deliverToExchange(exchange, {
          serverDomain: item.serverDomain,
          senderAddress: item.senderAddress,
          recipientAddresses: recipients,
          rawMessage
        });
        delivered = true;
        break;
      } catch (error) {
        lastError = oneLine((error as Error).message, 300);
      }
    }
    if (!delivered) {
      throw new Error(lastError);
    }
  }
}

export async function readQueuedDeliveries(context: QueueContext): Promise<QueuedDelivery[]> {
  let names: string[] = [];
  try {
    names = await readdir(context.queueDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
  const items: QueuedDelivery[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) {
      continue;
    }
    let item: QueuedDelivery;
    try {
      item = await readJson<QueuedDelivery>(path.join(context.queueDirectory, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      throw error;
    }
    if (/^[a-z0-9][a-z0-9-]{0,79}$/.test(item.identifier) && name === `${item.identifier}.json`) {
      items.push(item);
    }
  }
  items.sort((left, right) => Date.parse(left.nextAttemptAt) - Date.parse(right.nextAttemptAt));
  return items;
}

export function describeFailedEmail(item: QueuedDelivery): FailedEmail {
  let subject = "";
  try {
    subject = parseRawMessage(Buffer.from(item.rawEncoded || "", "base64")).subject;
  } catch {
    subject = "";
  }
  return {
    identifier: item.identifier,
    senderAddress: item.senderAddress,
    recipientAddresses: [...item.recipientAddresses],
    subject: subject || "(no subject)",
    attempts: item.attempts,
    nextAttemptAt: item.nextAttemptAt,
    lastError: item.lastError
  };
}

async function recordAccepted(context: QueueContext, item: QueuedDelivery, protocol: MailProtocol): Promise<void> {
  const described = describeFailedEmail(item);
  await rm(queuedFilePath(context, item.identifier), { force: true });
  await context.dependencies.activityLogger.record({
    protocol,
    action: ActivityAction.Deliver,
    remoteAddress: "",
    mailboxAddress: item.authenticatedAddress,
    senderAddress: item.senderAddress,
    recipientAddresses: item.recipientAddresses,
    subject: described.subject,
    byteCount: Buffer.from(item.rawEncoded, "base64").length,
    result: ActivityResult.Accepted,
    detail: "relayed"
  });
}

export async function bounce(context: QueueContext, senderAddress: string, recipients: string[], warning: string, domain: string): Promise<void> {
  if (!senderAddress || !(await context.dependencies.accountRepository.exists(senderAddress))) {
    return;
  }
  const rawBuffer = createRawMessage({
    fromName: "Mail Delivery",
    fromAddress: `mailer-daemon@${domain}`,
    toAddresses: [senderAddress],
    copyAddresses: [],
    subject: "Delivery failed",
    text: `The message could not be delivered to ${recipients.join(", ")}.\r\n\r\n${warning}`,
    messageIdentifierHeader: createMessageIdentifier(domain),
    inReplyTo: "",
    date: new Date()
  });
  const parsed = parseRawMessage(rawBuffer);
  const message = createStoredMessage(parsed, rawBuffer, `mailer-daemon@${domain}`);
  await context.dependencies.messageRepository.appendMessage(senderAddress, "inbox", message);
}

async function recordAnotherFailure(context: QueueContext, item: QueuedDelivery, error: unknown, protocol: MailProtocol): Promise<"waiting" | "givenUp"> {
  const domain = await context.dependencies.serverDomain();
  item.attempts += 1;
  item.lastError = oneLine((error as Error).message, 300);
  item.nextAttemptAt = new Date(Date.now() + Math.min(item.attempts, 12) * 5 * 60 * 1000).toISOString();
  const described = describeFailedEmail(item);
  if (item.attempts >= 8) {
    await rm(queuedFilePath(context, item.identifier), { force: true });
    await bounce(context, item.authenticatedAddress || item.senderAddress, item.recipientAddresses, item.lastError, domain);
    await context.dependencies.activityLogger.record({
      protocol,
      action: ActivityAction.Deliver,
      remoteAddress: "",
      mailboxAddress: item.authenticatedAddress,
      senderAddress: item.senderAddress,
      recipientAddresses: item.recipientAddresses,
      subject: described.subject,
      byteCount: 0,
      result: ActivityResult.Failed,
      detail: item.lastError
    });
    return "givenUp";
  }
  await writeQueue(context, item);
  return "waiting";
}

export async function sendQueued(context: QueueContext, item: QueuedDelivery, protocol: MailProtocol, sendNow: boolean): Promise<"sent" | "waiting" | "givenUp"> {
  return withLock(`outbound-item:${item.identifier}`, async () => {
    let current: QueuedDelivery;
    try {
      current = await readJson<QueuedDelivery>(queuedFilePath(context, item.identifier));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return "sent";
      }
      throw error;
    }
    if (!sendNow && Date.parse(current.nextAttemptAt) > Date.now()) {
      return "waiting";
    }
    try {
      await sendExternal(context, current);
      await recordAccepted(context, current, protocol);
      return "sent";
    } catch (error) {
      return recordAnotherFailure(context, current, error, protocol);
    }
  });
}

export function createQueuedDelivery(
  outbound: { serverDomain: string; senderAddress: string; authenticatedAddress: string; recipientAddresses: string[]; rawEncoded: string },
  initialAttempts: number,
  initialDelayMs: number,
  initialError: string
): QueuedDelivery {
  return {
    ...outbound,
    identifier: randomBytes(12).toString("hex"),
    attempts: initialAttempts,
    nextAttemptAt: new Date(Date.now() + initialDelayMs).toISOString(),
    lastError: initialError
  };
}