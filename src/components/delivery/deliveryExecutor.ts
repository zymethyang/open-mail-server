import { normalizeAddress, oneLine } from "../text/index.js";
import { parseRawMessage, createStoredMessage } from "../mime/index.js";
import { ActivityAction } from "../activity/enums/activityAction.js";
import { ActivityResult } from "../activity/enums/activityResult.js";
import { MailFolderName } from "../message/enums/mailFolderName.js";
import { InboundDisposition } from "../mailAuthentication/enums/inboundDisposition.js";
import { authenticateInboundMessage } from "../mailAuthentication/utils/inboundAuthentication.js";
import type { MessageDraft } from "../message/interfaces/mailTypes.js";
import type { DeliveryRequest, DeliveryResult } from "./interfaces/delivery.js";
import type { QueuedDelivery } from "./interfaces/queuedDelivery.js";
import type { AddressRoutes } from "../addressRoute/interfaces/addressRoutes.js";
import type { AddressRouteRepository } from "../addressRoute/index.js";
import { blockedSenderDetail, resolveDeliveryAddress } from "../addressRoute/utils/resolveDeliveryAddress.js";
import { inspectMessageContent } from "../messageFilter/utils/contentInspection.js";
import type { MailAuthenticationLookup } from "../mailAuthentication/interfaces/mailAuthenticationLookup.js";
import { deliveryError, bounce, sendExternal, writeQueue, sendQueued, createQueuedDelivery, type QueueContext } from "./queueManager.js";
import { assertSignedInSender } from "./senderValidation.js";
import type { SettingsRepository } from "../settings/index.js";
import type { DeliveryDependencies } from "./interfaces/delivery.js";

interface DeliverContext {
  dependencies: DeliveryDependencies;
  queueContext: QueueContext;
  addressRoutes: AddressRouteRepository;
  settingsRepository: SettingsRepository;
  mailAuthenticationLookup: MailAuthenticationLookup;
}

interface RecipientClassification {
  localRecipients: string[];
  externalRecipients: string[];
  missingRecipients: string[];
}

export async function executeDelivery(context: DeliverContext, request: DeliveryRequest): Promise<DeliveryResult> {
  const { dependencies, queueContext, addressRoutes, settingsRepository, mailAuthenticationLookup } = context;
  const domain = await dependencies.serverDomain();
  const announcedName = oneLine(await dependencies.announceName(), 253) || domain;
  if (!domain) {
    throw deliveryError("This server has no company domain yet", 450);
  }
  const envelopeFrom = normalizeAddress(request.fromAddress);
  const recipients = [...new Set(request.recipientAddresses.map((address) => normalizeAddress(address)).filter(Boolean))];
  if (!recipients.length) {
    throw deliveryError("No recipients");
  }
  if (!request.rawBuffer.length) {
    throw deliveryError("Empty message");
  }
  assertSignedInSender(request.rawBuffer, envelopeFrom, request.authenticatedAddress);
  const limits = (await settingsRepository.read()).limits;
  if (request.rawBuffer.length > limits.maximumMessageBytes) {
    throw deliveryError("The message is too large", 552);
  }

  const routes = await addressRoutes.read();
  await validateUnauthenticatedSender(request, routes, envelopeFrom);

  const classification = await classifyRecipients(recipients, domain, routes, dependencies, request.authenticatedAddress);
  await validateMissingRecipients(classification, request);
  await validateQuota(classification, request, limits.mailboxQuotaBytes, dependencies);

  const destinationFolder = await determineDestinationFolder(request, classification, envelopeFrom, mailAuthenticationLookup);

  const parsed = parseRawMessage(request.rawBuffer);
  const message = createStoredMessage(parsed, request.rawBuffer, envelopeFrom || request.authenticatedAddress);
  await deliverToLocalRecipients(classification.localRecipients, destinationFolder, message, dependencies);
  await deliverToSentFolder(request, message, dependencies);
  await handleMissingMailboxBounce(request, classification, message, domain, queueContext, dependencies);
  await recordLocalDelivery(request, classification, message, envelopeFrom, dependencies);

  const externalResult = await handleExternalRecipients(request, classification, message, announcedName, envelopeFrom, queueContext, dependencies);
  return {
    localRecipients: classification.localRecipients,
    externalRecipients: classification.externalRecipients,
    queuedRecipients: externalResult.queuedRecipients,
    warning: externalResult.warning
  };
}

async function validateUnauthenticatedSender(request: DeliveryRequest, routes: AddressRoutes, envelopeFrom: string): Promise<void> {
  if (request.authenticatedAddress) {
    return;
  }
  const blocked = blockedSenderDetail(routes, envelopeFrom, request.remoteAddress);
  if (blocked) {
    throw deliveryError(blocked);
  }
  const rejectedContent = inspectMessageContent(request.rawBuffer);
  if (rejectedContent) {
    throw deliveryError(rejectedContent);
  }
}

async function classifyRecipients(
  recipients: string[],
  domain: string,
  routes: AddressRoutes,
  dependencies: DeliveryDependencies,
  authenticatedAddress: string
): Promise<RecipientClassification> {
  const localRecipients: string[] = [];
  const externalRecipients: string[] = [];
  const missingRecipients: string[] = [];
  for (const recipient of recipients) {
    const resolution = await resolveDeliveryAddress(recipient, domain, routes, (mailboxAddress) => dependencies.accountRepository.exists(mailboxAddress));
    if (resolution.kind === "external") {
      if (!authenticatedAddress) {
        throw deliveryError("Relay denied");
      }
      externalRecipients.push(recipient);
      continue;
    }
    if (resolution.kind === "missing") {
      missingRecipients.push(recipient);
      continue;
    }
    for (const mailboxAddress of resolution.mailboxAddresses) {
      if (!localRecipients.includes(mailboxAddress)) {
        localRecipients.push(mailboxAddress);
      }
    }
  }
  return { localRecipients, externalRecipients, missingRecipients };
}

async function validateMissingRecipients(classification: RecipientClassification, request: DeliveryRequest): Promise<void> {
  const { missingRecipients } = classification;
  if (!missingRecipients.length || request.bounceMissingMailboxes) {
    return;
  }
  if (missingRecipients.length === 1) {
    throw deliveryError(`Mailbox ${missingRecipients[0]} does not exist`);
  }
  throw deliveryError(`Mailboxes ${missingRecipients.join(", ")} do not exist`);
}

async function validateQuota(
  classification: RecipientClassification,
  request: DeliveryRequest,
  quotaBytes: number,
  dependencies: DeliveryDependencies
): Promise<void> {
  for (const mailboxAddress of classification.localRecipients) {
    const used = await dependencies.messageRepository.mailboxSize(mailboxAddress);
    if (used + request.rawBuffer.length > quotaBytes) {
      throw deliveryError(`Mailbox ${mailboxAddress} is over its quota`, 552);
    }
  }
}

async function determineDestinationFolder(
  request: DeliveryRequest,
  classification: RecipientClassification,
  envelopeFrom: string,
  mailAuthenticationLookup: MailAuthenticationLookup
): Promise<MailFolderName> {
  if (request.authenticatedAddress || !classification.localRecipients.length) {
    return MailFolderName.Inbox;
  }
  const verdict = await authenticateInboundMessage(request.rawBuffer, envelopeFrom, request.remoteAddress, mailAuthenticationLookup);
  if (verdict.disposition === InboundDisposition.Reject) {
    throw deliveryError(verdict.detail);
  }
  if (verdict.disposition === InboundDisposition.Defer) {
    throw deliveryError(verdict.detail, 451);
  }
  if (verdict.disposition === InboundDisposition.Quarantine) {
    return MailFolderName.Junk;
  }
  return MailFolderName.Inbox;
}

async function deliverToLocalRecipients(
  localRecipients: string[],
  destinationFolder: MailFolderName,
  message: MessageDraft,
  dependencies: DeliveryDependencies
): Promise<void> {
  for (const recipient of localRecipients) {
    await dependencies.messageRepository.appendMessage(recipient, destinationFolder, {
      ...message,
      seen: false,
      draft: false,
      deleted: false
    });
  }
}

async function deliverToSentFolder(
  request: DeliveryRequest,
  message: MessageDraft,
  dependencies: DeliveryDependencies
): Promise<void> {
  if (!request.authenticatedAddress) {
    return;
  }
  await dependencies.messageRepository.appendMessage(request.authenticatedAddress, MailFolderName.Sent, {
    ...message,
    seen: true,
    draft: false,
    deleted: false
  });
}

async function handleMissingMailboxBounce(
  request: DeliveryRequest,
  classification: RecipientClassification,
  message: MessageDraft,
  domain: string,
  queueContext: QueueContext,
  dependencies: DeliveryDependencies
): Promise<void> {
  const { missingRecipients } = classification;
  if (!request.bounceMissingMailboxes || !missingRecipients.length) {
    return;
  }
  const warning = missingRecipients.length === 1
    ? `${missingRecipients[0]} is not a mailbox on this server.`
    : `These addresses are not mailboxes on this server: ${missingRecipients.join(", ")}.`;
  await bounce(queueContext, request.authenticatedAddress, missingRecipients, warning, domain);
  await dependencies.activityLogger.record({
    protocol: request.protocol,
    action: ActivityAction.Deliver,
    remoteAddress: request.remoteAddress,
    mailboxAddress: request.authenticatedAddress,
    senderAddress: normalizeAddress(request.fromAddress),
    recipientAddresses: missingRecipients,
    subject: message.subject,
    byteCount: 0,
    result: ActivityResult.Failed,
    detail: warning
  });
}

async function recordLocalDelivery(
  request: DeliveryRequest,
  classification: RecipientClassification,
  message: MessageDraft,
  envelopeFrom: string,
  dependencies: DeliveryDependencies
): Promise<void> {
  const { localRecipients } = classification;
  if (!localRecipients.length) {
    return;
  }
  await dependencies.activityLogger.record({
    protocol: request.protocol,
    action: ActivityAction.Deliver,
    remoteAddress: request.remoteAddress,
    mailboxAddress: localRecipients.join(", "),
    senderAddress: envelopeFrom,
    recipientAddresses: localRecipients,
    subject: message.subject,
    byteCount: request.rawBuffer.length,
    result: ActivityResult.Delivered,
    detail: request.authenticatedAddress ? "sent" : "stored"
  });
}

async function handleExternalRecipients(
  request: DeliveryRequest,
  classification: RecipientClassification,
  message: MessageDraft,
  announcedName: string,
  envelopeFrom: string,
  queueContext: QueueContext,
  dependencies: DeliveryDependencies
): Promise<{ queuedRecipients: string[]; warning: string }> {
  const { externalRecipients } = classification;
  const queuedRecipients: string[] = [];
  let warning = "";
  if (!externalRecipients.length) {
    return { queuedRecipients, warning };
  }
  const outbound = {
    serverDomain: announcedName,
    senderAddress: envelopeFrom || request.authenticatedAddress,
    authenticatedAddress: request.authenticatedAddress,
    recipientAddresses: externalRecipients,
    rawEncoded: request.rawBuffer.toString("base64")
  };
  const queued: QueuedDelivery = createQueuedDelivery(outbound, 0, 15 * 60 * 1000, "The message is waiting to be sent.");
  if (request.acceptExternalImmediately) {
    await writeQueue(queueContext, queued);
    queuedRecipients.push(...externalRecipients);
    void sendQueued(queueContext, queued, request.protocol, true).catch((error: unknown) => {
      console.error(oneLine((error as Error).message, 300));
    });
    return { queuedRecipients, warning };
  }
  try {
    await sendExternal(queueContext, outbound);
    await dependencies.activityLogger.record({
      protocol: request.protocol,
      action: ActivityAction.Deliver,
      remoteAddress: request.remoteAddress,
      mailboxAddress: request.authenticatedAddress,
      senderAddress: outbound.senderAddress,
      recipientAddresses: externalRecipients,
      subject: message.subject,
      byteCount: request.rawBuffer.length,
      result: ActivityResult.Accepted,
      detail: "relayed"
    });
  } catch (error) {
    warning = oneLine((error as Error).message, 300);
    const failedQueued = createQueuedDelivery(outbound, 1, 60 * 1000, warning);
    await writeQueue(queueContext, failedQueued);
    queuedRecipients.push(...externalRecipients);
    await dependencies.activityLogger.record({
      protocol: request.protocol,
      action: ActivityAction.Queue,
      remoteAddress: request.remoteAddress,
      mailboxAddress: request.authenticatedAddress,
      senderAddress: outbound.senderAddress,
      recipientAddresses: externalRecipients,
      subject: message.subject,
      byteCount: request.rawBuffer.length,
      result: ActivityResult.Queued,
      detail: warning
    });
  }
  return { queuedRecipients, warning };
}