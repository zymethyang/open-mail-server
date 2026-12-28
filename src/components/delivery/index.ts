import path from "node:path";
import { readdir } from "node:fs/promises";
import { emptyMailAuthenticationLookup } from "../mailAuthentication/dnsLookup.js";
import type { DeliveryDependencies, DeliveryService as DeliveryServiceContract } from "./interfaces/delivery.js";
import { AddressRouteRepository } from "../addressRoute/index.js";
import { SettingsRepository } from "../settings/index.js";
import { MailProtocol } from "../protocol/enums/mailProtocol.js";
import {
  deliveryError,
  readQueuedDeliveries,
  describeFailedEmail,
  sendQueued,
  type QueueContext
} from "./queueManager.js";
import { executeDelivery } from "./deliveryExecutor.js";

function createDeliveryService(dependencies: DeliveryDependencies): DeliveryServiceContract {
  const queueDirectory = path.join(dependencies.storageDirectory, "outbound-queue");
  const mailAuthenticationLookup = dependencies.mailAuthenticationLookup || emptyMailAuthenticationLookup();
  const addressRoutes = new AddressRouteRepository(dependencies.storageDirectory);
  const settingsRepository = new SettingsRepository(dependencies.storageDirectory, dependencies.maximumMessageBytes);
  const queueContext: QueueContext = { queueDirectory, dependencies };
  const deliverContext = {
    dependencies,
    queueContext,
    addressRoutes,
    settingsRepository,
    mailAuthenticationLookup
  };

  return {
    async deliver(request) {
      return executeDelivery(deliverContext, request);
    },

    async processQueue() {
      const queuedDeliveries = await readQueuedDeliveries(queueContext);
      for (const item of queuedDeliveries) {
        if (Date.parse(item.nextAttemptAt) > Date.now()) {
          continue;
        }
        await sendQueued(queueContext, item, MailProtocol.Smtp, false);
      }
    },

    async listFailedEmail() {
      const queuedDeliveries = await readQueuedDeliveries(queueContext);
      return queuedDeliveries.map((item) => describeFailedEmail(item));
    },

    async resendFailedEmail(identifiers: string[]) {
      const queuedDeliveries = await readQueuedDeliveries(queueContext);
      const requested = [...new Set(identifiers.map((identifier) => identifier.trim()).filter(Boolean))];
      const selected = requested.length
        ? requested.map((identifier) => {
            const item = queuedDeliveries.find((queued) => queued.identifier === identifier);
            if (!item) {
              throw deliveryError(`Failed email ${identifier} was not found`, 404);
            }
            return item;
          })
        : queuedDeliveries;
      const sent: string[] = [];
      const givenUp: string[] = [];
      for (const item of selected) {
        const outcome = await sendQueued(queueContext, item, MailProtocol.Web, true);
        if (outcome === "sent") {
          sent.push(item.identifier);
        } else if (outcome === "givenUp") {
          givenUp.push(item.identifier);
        }
      }
      return {
        sent,
        givenUp,
        stillWaiting: (await readQueuedDeliveries(queueContext)).map((item) => describeFailedEmail(item))
      };
    },

    async queuedCount() {
      try {
        const names = await readdir(queueDirectory);
        return names.filter((name) => name.endsWith(".json")).length;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return 0;
        }
        throw error;
      }
    }
  };
}

export class DeliveryService implements DeliveryServiceContract {
  private readonly service: DeliveryServiceContract;

  constructor(dependencies: DeliveryDependencies) {
    this.service = createDeliveryService(dependencies);
  }

  deliver(request: Parameters<DeliveryServiceContract["deliver"]>[0]) {
    return this.service.deliver(request);
  }

  processQueue() {
    return this.service.processQueue();
  }

  queuedCount() {
    return this.service.queuedCount();
  }

  listFailedEmail() {
    return this.service.listFailedEmail();
  }

  resendFailedEmail(identifiers: string[]) {
    return this.service.resendFailedEmail(identifiers);
  }
}