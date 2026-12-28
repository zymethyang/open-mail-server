import type { AccountRepository } from "../../account/interfaces/accountRepository.js";
import type { ActivityLogger } from "../../activity/interfaces/activityLogger.js";
import type { DeliveryService } from "../../delivery/interfaces/delivery.js";
import type { MessageRepository } from "../../message/interfaces/messageRepository.js";
import type { OrganizationRepository } from "../../organization/interfaces/organizationRepository.js";
import type { SettingsRepository } from "../../settings/interfaces/settings.js";
import type { SignInGuard } from "../../signIn/interfaces/signInGuard.js";

export interface McpDependencies {
  accountRepository: AccountRepository;
  messageRepository: MessageRepository;
  deliveryService: DeliveryService;
  organizationRepository: OrganizationRepository;
  settingsRepository: SettingsRepository;
  signInGuard: SignInGuard;
  // MCP-03: audit trail for rejected MCP authentications, mirroring the web
  // sign-in activity record. Never carries password material.
  activityLogger: ActivityLogger;
}