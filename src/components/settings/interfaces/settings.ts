import type { RelaySecurity } from "../enums/relaySecurity.js";

export interface MailRelaySettings {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  /**
   * Relay password is stored encrypted at rest using AES-256-GCM via secureStorage.
   * 
   * SECURITY WARNING: The storage-key file (storage-key) provides the encryption key.
   * Anyone with access to this file can decrypt all stored secrets including the relay password.
   * 
   * PROTECTION REQUIREMENTS:
   * - Protect the storage-key file with OS-level access controls (filesystem permissions)
   * - Use Docker volume isolation or encrypted filesystems for the storage directory
   * - Restrict access to the storage directory to the server process only
   * - Never commit the storage-key file to version control
   * - Consider using a separate encryption key derived from a user-provided passphrase
   *   for high-security deployments (not yet implemented)
   * 
   * The password is held in memory as plaintext during relay connection establishment.
   */
  password: string;
  security: RelaySecurity;
}

export interface ListenerSettings {
  host: string;
  webPort: number;
  smtpPort: number;
  smtpSecurePort: number;
  smtpSubmissionPort: number;
  imapPort: number;
  imapSecurePort: number;
  pop3Port: number;
  pop3SecurePort: number;
  secureWeb: boolean;
}

export interface StorageLimits {
  maximumMessageBytes: number;
  mailboxQuotaBytes: number;
  maximumUnauthenticatedConnections: number;
  maximumUnauthenticatedMessages: number;
}

export interface ServerSettings {
  publicHostname: string;
  relay: MailRelaySettings;
  listeners: ListenerSettings;
  listenersSaved: boolean;
  limits: StorageLimits;
}

interface PublicServerSettings {
  publicHostname: string;
  relay: {
    enabled: boolean;
    host: string;
    port: number;
    username: string;
    security: RelaySecurity;
    passwordSaved: boolean;
  };
  secureWeb: boolean;
  limits: StorageLimits;
}

export interface SettingsRepository {
  read(): Promise<ServerSettings>;
  update(input: {
    publicHostname?: string;
    relay: {
      enabled: boolean;
      host: string;
      port: number;
      username: string;
      password: string;
      security: RelaySecurity;
    };
    secureWeb?: boolean;
    limits?: Partial<StorageLimits>;
  }): Promise<PublicServerSettings>;
  present(settings: ServerSettings): PublicServerSettings;
}
