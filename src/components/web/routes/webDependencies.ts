import type { Configuration } from "../../configuration/index.js";
import type { AccountRepository } from "../../account/interfaces/accountRepository.js";
import type { OrganizationRepository } from "../../organization/interfaces/organizationRepository.js";
import type { MessageRepository } from "../../message/interfaces/messageRepository.js";
import type { SessionRepository } from "../../session/interfaces/sessionRepository.js";
import type { ActivityLogger } from "../../activity/interfaces/activityLogger.js";
import type { DeliveryService } from "../../delivery/interfaces/delivery.js";
import type { SignInGuard } from "../../signIn/interfaces/signInGuard.js";
import type { SettingsRepository } from "../../settings/interfaces/settings.js";
import type { CertificateDescription, ServerCertificate } from "../../certificate/index.js";
import type { ListenerStatus } from "../interfaces/listenerStatus.js";
import type { MailboxEvents } from "../../mailboxEvents/interfaces/mailboxEvents.js";

export interface WebServerDependencies {
  configuration: Configuration;
  accountRepository: AccountRepository;
  organizationRepository: OrganizationRepository;
  messageRepository: MessageRepository;
  mailboxEvents: MailboxEvents;
  sessionRepository: SessionRepository;
  activityLogger: ActivityLogger;
  deliveryService: DeliveryService;
  signInGuard: SignInGuard;
  listenerStatus: ListenerStatus[];
  certificate: ServerCertificate;
  serverName(): Promise<string>;
  settingsRepository: SettingsRepository;
  readCertificate(): Promise<CertificateDescription>;
  replaceCertificate(certificatePem: string, privateKeyPem: string, intermediateCertificatesPem?: string): Promise<CertificateDescription>;
  issueAcmeCertificate?: () => Promise<CertificateDescription>;
  renewAcmeCertificate?: () => Promise<CertificateDescription>;
  requestProcessRestart?: () => void;
}