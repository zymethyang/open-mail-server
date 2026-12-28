import net from "node:net";
import tls from "node:tls";
import { oneLine } from "../text/index.js";
import { ImapCommand } from "./enums/imapCommand.js";
import { listen } from "../protocol/utils/listen.js";
import { createProtocolReader } from "../protocol/index.js";
import { secureOptions } from "../protocol/utils/transportSecurity.js";
import type { ImapServerInput, ImapContext, ImapSession } from "./interfaces/imapSession.js";
import { capabilityText } from "./utils/imapHelpers.js";
import { tokenizeImap } from "./utils/imapMailbox.js";
import { handleConnectionCommands, handleAuthenticationCommands, requireAccount, finishIdle, handlePlainAuthentication } from "./handlers/connectionCommands.js";
import { handleFolderListingCommands, handleFolderManagementCommands, handleIdleCommand } from "./handlers/folderCommands.js";
import { handleMessageAccessCommands, handleMessageOperations, handleAppend } from "./handlers/messageCommands.js";

export { type FetchItem } from "./utils/imapMailbox.js";

export class ImapServer {
  constructor(private readonly input: ImapServerInput) {}

  async start(): Promise<{ server: net.Server; port: number }> {
    const input = this.input;
    const handleConnection = (socket: net.Socket) => {
      socket.setTimeout(30 * 60 * 1000, () => socket.destroy());
      const reader = createProtocolReader({ acceptLiterals: true, maximumDataBytes: input.configuration.maximumMessageBytes });
      const session: ImapSession = {
        account: null,
        secure: input.secure,
        selected: null,
        authenticationPlain: false,
        authenticationTag: "",
        idle: false,
        idleTag: "",
        stopIdleNotifications: () => undefined
      };
      const context: ImapContext = { input, session, reader, socket };

      reader.onLiteralRequest = () => {
        reader.send("+ Ready\r\n");
      };
      reader.onLine = (line) => {
        if (session.idle) {
          finishIdle(context, line);
          return;
        }
        return handleLine(context, line);
      };
      reader.onLiteral = (line, literal) => handleAppend(context, line, literal);
      reader.onClose = () => {
        session.idle = false;
        session.stopIdleNotifications();
      };
      reader.attach(socket);
      reader.send(`* OK [CAPABILITY ${capabilityText(session.secure)}] Open Mail Server ready\r\n`);
    };

    const server = input.secure
      ? tls.createServer(secureOptions(input.certificate), handleConnection)
      : net.createServer(handleConnection);
    const port = await listen(server, input.port, input.configuration.host);
    return { server, port };
  }
}

async function handleLine(context: ImapContext, line: string): Promise<void> {
  const { session, reader } = context;
  if (session.authenticationPlain) {
    await handlePlainAuthentication(context, line);
    return;
  }

  const tokens = tokenizeImap(line);
  const tag = String(tokens[0] || "*");
  let command = String(tokens[1] || "").toUpperCase();
  let argumentStart = 2;
  let useUniqueIdentifier = false;
  if (command === ImapCommand.UniqueIdentifier) {
    useUniqueIdentifier = true;
    command = String(tokens[2] || "").toUpperCase();
    argumentStart = 3;
  }

  try {
    if (await handleConnectionCommands(context, command, tag)) {
      return;
    }
    if (await handleAuthenticationCommands(context, command, tag, tokens)) {
      return;
    }
    if (!requireAccount(context, tag) || !session.account) {
      return;
    }
    if (command === ImapCommand.Idle) {
      await handleIdleCommand(context, tag);
      return;
    }
    if (await handleFolderListingCommands(context, command, tag, tokens)) {
      return;
    }
    if (await handleFolderManagementCommands(context, command, tag, tokens, argumentStart)) {
      return;
    }
    if (await handleMessageAccessCommands(context, command, tag)) {
      return;
    }
    if (await handleMessageOperations(context, command, tag, tokens, argumentStart, useUniqueIdentifier)) {
      return;
    }
    reader.send(`${tag} BAD Command not supported\r\n`);
  } catch (error) {
    handleImapError(context, tag, error);
  }
}

function handleImapError(context: ImapContext, tag: string, error: unknown): void {
  const { reader, socket } = context;
  const remoteAddress = socket.remoteAddress || "unknown";
  console.error(`IMAP error from ${remoteAddress}:`, error);

  const imapError = error as { imapStatus?: string; statusCode?: number; message?: string };
  let status = imapError.imapStatus;

  if (!status) {
    if (imapError.statusCode === 400) {
      status = "NO";
    } else {
      status = "BAD";
    }
  }

  const message = status === "BAD" ? "Internal error" : oneLine(imapError.message || "Command failed");
  reader.send(`${tag} ${status} ${message}\r\n`);
}