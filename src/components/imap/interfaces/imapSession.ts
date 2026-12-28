import type net from "node:net";
import type { Configuration } from "../../configuration/index.js";
import type { AccountRepository } from "../../account/interfaces/accountRepository.js";
import type { ActivityLogger } from "../../activity/interfaces/activityLogger.js";
import type { MessageRepository } from "../../message/interfaces/messageRepository.js";
import type { PublicAccount } from "../../account/interfaces/accountRecord.js";
import type { ServerCertificate } from "../../certificate/index.js";
import type { SignInGuard } from "../../signIn/interfaces/signInGuard.js";
import type { MailboxEvents } from "../../mailboxEvents/interfaces/mailboxEvents.js";
import type { SelectedFolder } from "./selectedFolder.js";

export interface ImapServerInput {
  configuration: Configuration;
  port: number;
  secure: boolean;
  certificate: ServerCertificate;
  accountRepository: AccountRepository;
  messageRepository: MessageRepository;
  signInGuard: SignInGuard;
  activityLogger: ActivityLogger;
  mailboxEvents: MailboxEvents;
}

export interface ImapSession {
  account: PublicAccount | null;
  secure: boolean;
  selected: SelectedFolder | null;
  authenticationPlain: boolean;
  authenticationTag: string;
  idle: boolean;
  idleTag: string;
  stopIdleNotifications: () => void;
}

export interface ImapContext {
  input: ImapServerInput;
  session: ImapSession;
  reader: ProtocolReader;
  socket: net.Socket;
}

export interface ProtocolReader {
  send(data: string | Buffer): void;
  close(): void;
  attach(socket: net.Socket): void;
}