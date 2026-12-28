import type net from "node:net";
import { normalizeAddress } from "../../text/index.js";
import { verifyProtocolSignIn } from "../../account/utils/protocolSignIn.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { ImapCommand } from "../enums/imapCommand.js";
import type { ImapContext } from "../interfaces/imapSession.js";
import { capabilityText } from "../utils/imapHelpers.js";
import { upgradeToTls } from "../../protocol/utils/transportSecurity.js";
import type { ImapToken } from "../utils/imapMailbox.js";

export async function handleConnectionCommands(context: ImapContext, command: string, tag: string): Promise<boolean> {
  const { input, session, reader, socket } = context;
  if (command === ImapCommand.Capability) {
    reader.send(`* CAPABILITY ${capabilityText(session.secure)}\r\n`);
    reader.send(`${tag} OK CAPABILITY completed\r\n`);
    return true;
  }
  if (command === ImapCommand.NoOperation || command === ImapCommand.Check) {
    if (session.selected) {
      await announceCount(context);
    }
    reader.send(`${tag} OK ${command} completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Logout) {
    reader.send(`* BYE Open Mail Server closing\r\n`);
    reader.send(`${tag} OK LOGOUT completed\r\n`);
    reader.close();
    return true;
  }
  if (command === ImapCommand.Identify) {
    reader.send(`* ID ("name" "Open Mail Server")\r\n`);
    reader.send(`${tag} OK ID completed\r\n`);
    return true;
  }
  if (command === ImapCommand.Enable || command === ImapCommand.Namespace) {
    if (command === ImapCommand.Namespace) {
      reader.send('* NAMESPACE (("" "/")) NIL NIL\r\n');
    }
    reader.send(`${tag} OK ${command} completed\r\n`);
    return true;
  }
  if (command === ImapCommand.StartTls) {
    if (session.secure || session.account) {
      reader.send(`${tag} NO STARTTLS is not available now\r\n`);
      return true;
    }
    reader.send(`${tag} OK Begin TLS now\r\n`);
    const secureSocket = await upgradeToTls(socket as net.Socket, input.certificate);
    reader.attach(secureSocket);
    session.secure = true;
    return true;
  }
  return false;
}

export async function announceCount(context: ImapContext): Promise<void> {
  const { input, session, reader } = context;
  if (!session.account || !session.selected) {
    return;
  }
  const messages = await input.messageRepository.listMessages(session.account.address, session.selected.folder.storageName);
  session.selected.messages = messages;
  reader.send(`* ${messages.length} EXISTS\r\n`);
}

export async function handleAuthenticationCommands(context: ImapContext, command: string, tag: string, tokens: ImapToken[]): Promise<boolean> {
  const { reader } = context;
  if (command === ImapCommand.Login) {
    await signIn(context, tag, String(tokens[2] || ""), String(tokens[3] || ""));
    return true;
  }
  if (command === ImapCommand.Authenticate) {
    if (String(tokens[2] || "").toUpperCase() !== "PLAIN") {
      reader.send(`${tag} NO Unsupported authentication\r\n`);
      return true;
    }
    if (tokens[3]) {
      const decoded = Buffer.from(String(tokens[3]), "base64").toString("utf8").split("\u0000");
      await signIn(context, tag, decoded[1] || "", decoded[2] || "");
      return true;
    }
    context.session.authenticationPlain = true;
    context.session.authenticationTag = tag;
    reader.send("+\r\n");
    return true;
  }
  return false;
}

export async function signIn(context: ImapContext, tag: string, username: string, password: string): Promise<void> {
  const { input, session, reader, socket } = context;
  if (!session.secure) {
    reader.send(`${tag} NO Sign in requires TLS\r\n`);
    return;
  }
  const key = `sign-in:${normalizeAddress(username) || username}`;
  const blocked = input.signInGuard.rejectionMessage(key);
  if (blocked) {
    reader.send(`${tag} NO ${blocked}\r\n`);
    return;
  }
  const result = await verifyProtocolSignIn(input.accountRepository, username, password);
  if (!result.account) {
    input.signInGuard.recordFailure(key);
    const detail = "Invalid credentials";
    await input.activityLogger.record({
      protocol: MailProtocol.Imap,
      action: ActivityAction.SignIn,
      remoteAddress: socket.remoteAddress || "",
      mailboxAddress: normalizeAddress(username),
      senderAddress: "",
      recipientAddresses: [],
      subject: "",
      byteCount: 0,
      result: ActivityResult.Rejected,
      detail
    });
    reader.send(`${tag} NO ${detail}\r\n`);
    return;
  }
  const account = result.account;
  input.signInGuard.recordSuccess(key);
  session.account = account;
  await input.messageRepository.ensureMailbox(account.address);
  reader.send(`${tag} OK Sign in completed\r\n`);
}

export function requireAccount(context: ImapContext, tag: string): boolean {
  if (context.session.account) {
    return true;
  }
  context.reader.send(`${tag} NO Sign in required\r\n`);
  return false;
}

export function requireSelected(context: ImapContext, tag: string): boolean {
  if (!requireAccount(context, tag)) {
    return false;
  }
  if (!context.session.selected) {
    context.reader.send(`${tag} NO Select a folder first\r\n`);
    return false;
  }
  return true;
}

export function finishIdle(context: ImapContext, line: string): void {
  const { session, reader } = context;
  session.idle = false;
  session.stopIdleNotifications();
  session.stopIdleNotifications = () => undefined;
  if (line.trim().toUpperCase() === ImapCommand.Done) {
    reader.send(`${session.idleTag} OK IDLE completed\r\n`);
    return;
  }
  reader.send(`${session.idleTag} BAD Expected DONE\r\n`);
}

export async function handlePlainAuthentication(context: ImapContext, line: string): Promise<boolean> {
  const { session, reader } = context;
  const tag = session.authenticationTag;
  session.authenticationPlain = false;
  if (line.trim() === "*") {
    reader.send(`${tag} BAD Authentication cancelled\r\n`);
    return true;
  }
  const decoded = Buffer.from(line.trim(), "base64").toString("utf8").split("\u0000");
  await signIn(context, tag, decoded[1] || "", decoded[2] || "");
  return true;
}