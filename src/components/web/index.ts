import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { maximumConfigurableMessageBytes } from "../configuration/constants/serverDefaults.js";
import { contentTypes } from "./constants/contentTypes.js";
import { HttpError } from "../httpError/index.js";
import { ApiEndpoint } from "./enums/apiEndpoint.js";
import { AddressRouteRepository } from "../addressRoute/index.js";
import { listen } from "../protocol/utils/listen.js";
import { secureOptions } from "../protocol/utils/transportSecurity.js";
import type { ListenerStatus } from "./interfaces/listenerStatus.js";
import { projectDirectoryFrom } from "../configuration/utils/projectDirectory.js";
import { readCookies, readSessionIdentifier, sendJson } from "./routes/shared.js";
import { setSecurityHeaders, enforceOriginCheck } from "./routes/middleware.js";
import type { WebServerDependencies } from "./routes/webDependencies.js";
import { handleBootstrap, handleSetup, hostingGuide, mailClientSettings } from "./routes/setupRoutes.js";
import { handleSignIn, handleOtpVerification, handleSignOut } from "./routes/sessionRoutes.js";
import {
  handleActivitySummary,
  handleActivityAttention,
  handleActivityAttentionReset,
  handleActivityLogs,
  handleFailedEmail,
  handleFailedEmailResend
} from "./routes/activityRoutes.js";
import {
  handleMailboxList,
  handleMailboxCreate,
  handleMailboxPassword,
  handleMailboxAccess,
  handleFolderList
} from "./routes/mailboxRoutes.js";
import {
  handleAccountPassword,
  handleAccountOtpStart,
  handleAccountOtpConfirm,
  handleAccountOtpRemove,
  handleMailClientSettings,
  handleMailboxEvents
} from "./routes/accountRoutes.js";
import {
  handleSendMessage,
  handleCreateDraft,
  handleFolderMessages,
  matchFolderRoute
} from "./routes/messageRoutes.js";
import {
  handleSettingsGet,
  handleSettingsUpdate
} from "./routes/adminRoutes.js";
import {
  handleAddressRoutesGet,
  handleAddressRoutesPost
} from "./routes/addressRouteHandlers.js";
import {
  handleBackupList,
  handleBackupCreate,
  handleBackupDelete,
  handleBackupRestore,
  handleBackupStorageKeyDownload
} from "./routes/backupRoutes.js";
import {
  handleCertificateGet,
  handleCertificateReplace,
  handleAcmeIssue,
  handleAcmeRenew
} from "./routes/certificateRoutes.js";
import { requireAdministrator, requireAccount, requireCsrfToken, requestIsMutating } from "./routes/shared.js";
import { handleMcpRequest, mcpEndpointPath } from "../mcp/index.js";
export type { ListenerStatus };

const frontendExtensions = new Set([".html", ".css", ".js", ".svg"]);

function frontendDirectories(): string[] {
  const projectDirectory = projectDirectoryFrom(import.meta.url);
  return [path.join(projectDirectory, "dist", "web"), path.join(projectDirectory, "src", "web")];
}

function isConsoleApplicationPath(requestPath: string): boolean {
  return (
    requestPath === "/account" ||
    requestPath === "/overview" ||
    requestPath.startsWith("/overview/") ||
    requestPath === "/mailbox" ||
    requestPath.startsWith("/mailbox/") ||
    requestPath.startsWith("/admin/")
  );
}

export function isResolvedPathInsideRoot(candidate: string, resolvedRoot: string): boolean {
  return candidate === resolvedRoot || candidate.startsWith(`${resolvedRoot}${path.sep}`);
}

async function resolvePublicFile(requestPath: string): Promise<string | null> {
  const relativePath = requestPath === "/" || isConsoleApplicationPath(requestPath) ? "index.html" : requestPath.replace(/^\/+/, "");
  for (const root of frontendDirectories()) {
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, relativePath);
    if (!isResolvedPathInsideRoot(candidate, resolvedRoot)) {
      return null;
    }
    if (!frontendExtensions.has(path.extname(candidate))) {
      continue;
    }
    try {
      const info = await stat(candidate);
      if (info.isFile()) {
        return candidate;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
  return null;
}

async function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maximumConfigurableMessageBytes * 2) {
      throw new HttpError(413, "Request is too large");
    }
    chunks.push(buffer);
  }
  if (!size) {
    return {};
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError(400, "Invalid JSON");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    throw new HttpError(400, "Invalid JSON");
  }
}

const companyApiPrefixes = [ApiEndpoint.Activity, ApiEndpoint.FailedEmail, ApiEndpoint.Mailboxes, ApiEndpoint.AddressRoutes, ApiEndpoint.Settings, ApiEndpoint.Certificate, ApiEndpoint.Backup];

function companyApiPath(pathName: string): boolean {
  return companyApiPrefixes.some((prefix) => pathName === prefix || pathName.startsWith(`${prefix}/`));
}

function personalApiPath(pathName: string): boolean {
  return (
    pathName === ApiEndpoint.MailboxEvents ||
    pathName === ApiEndpoint.MailClientSettings ||
    pathName === ApiEndpoint.Folders ||
    pathName === ApiEndpoint.Messages ||
    pathName === ApiEndpoint.Drafts ||
    pathName.startsWith(`${ApiEndpoint.Folders}/`) ||
    pathName.startsWith("/api/account/")
  );
}

export function createWebServer(dependencies: WebServerDependencies): http.Server | https.Server {
  const addressRouteRepository = new AddressRouteRepository(dependencies.configuration.storageDirectory);

  const handler = async (request: http.IncomingMessage, response: http.ServerResponse) => {
    setSecurityHeaders(response, request);
    try {
      const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);
      if (request.method === "GET" && requestUrl.pathname === "/health") {
        const failed = dependencies.listenerStatus.filter((listener) => !listener.started);
        sendJson(response, failed.length ? 503 : 200, { ok: failed.length === 0 });
        return;
      }
      const host = request.headers.host || `127.0.0.1:${dependencies.configuration.webPort}`;
      const url = new URL(request.url || "/", `http://${host}`);
      enforceOriginCheck(request, host);
      // The MCP endpoint authenticates each request with HTTP Basic credentials
      // (mailbox address and password), so it bypasses cookie sessions, CSRF, and
      // the /api routing table entirely. It is self-contained: it reads its own
      // body, answers its own errors, and never touches another mailbox.
      if (url.pathname === mcpEndpointPath) {
        await handleMcpRequest(request, response, dependencies);
        return;
      }
      const cookies = readCookies(request);
      const session = await dependencies.sessionRepository.read(readSessionIdentifier(cookies));
      const found = session ? await dependencies.accountRepository.findAccount(session.address) : null;
      const account = found && !found.disabled ? found : null;
      const pathName = url.pathname;
      const body =
        request.method === "GET" ||
        request.method === "HEAD" ||
        (request.method === "DELETE" && pathName !== ApiEndpoint.Backup)
          ? {}
          : await readJsonBody(request);
      const handled = await route({ request, response, url, account, body, session }, dependencies, addressRouteRepository);
      if (handled) {
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        throw new HttpError(404, "Not found");
      }
      const filePath = await resolvePublicFile(url.pathname);
      if (!filePath) {
        throw new HttpError(404, "Not found");
      }
      const extension = path.extname(filePath);
      const cacheControl = extension === ".html" ? "no-cache" : "public, max-age=86400";
      const fileContents = await readFile(filePath);
      const etag = `"${createHash("sha256").update(fileContents).digest("hex").slice(0, 16)}"`;
      const requestIfNoneMatch = request.headers["if-none-match"];
      if (requestIfNoneMatch === etag) {
        response.writeHead(304, { ETag: etag, "Cache-Control": cacheControl });
        response.end();
        return;
      }
      response.writeHead(200, {
        "Content-Type": contentTypes[extension] || "application/octet-stream",
        "Cache-Control": cacheControl,
        ETag: etag
      });
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      response.end(fileContents);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const statusCode = error instanceof HttpError ? error.statusCode : (error as { statusCode?: number }).statusCode || 500;
      if (statusCode >= 500) {
        console.error(error);
      }
      sendJson(response, statusCode, { error: statusCode >= 500 ? "Something went wrong" : (error as Error).message });
    }
  };

  const server = dependencies.configuration.secureWeb
    ? https.createServer(secureOptions(dependencies.certificate), handler)
    : http.createServer(handler);

  return server;
}

export function startWebServer(server: http.Server | https.Server, port: number, host: string): Promise<number> {
  return listen(server, port, host);
}

async function route(
  context: import("./interfaces/serverRequest.js").ServerRequest,
  dependencies: WebServerDependencies,
  addressRouteRepository: AddressRouteRepository
): Promise<boolean> {
  const organization = await dependencies.organizationRepository.read();

  if (await handleBootstrap(context, organization, dependencies)) return true;
  if (await handleSetup(context, dependencies)) return true;
  if (await handleSignIn(context, organization, dependencies)) return true;
  if (await handleOtpVerification(context, organization, dependencies)) return true;
  if (await handleSignOut(context, dependencies)) return true;

  const { request, url } = context;
  const pathName = url.pathname;

  if (!pathName.startsWith(`${ApiEndpoint.Root}/`)) {
    return false;
  }

  if (companyApiPath(pathName)) {
    requireAdministrator(context);
    if (requestIsMutating(request)) {
      requireCsrfToken(context);
    }
  }

  if (await handleActivitySummary(context, organization, dependencies, hostingGuide)) return true;
  if (await handleActivityAttention(context, dependencies)) return true;
  if (await handleActivityAttentionReset(context, dependencies)) return true;
  if (await handleActivityLogs(context, dependencies)) return true;
  if (await handleFailedEmail(context, dependencies)) return true;
  if (await handleFailedEmailResend(context, dependencies)) return true;

  if (await handleMailboxList(context, dependencies)) return true;
  if (await handleMailboxCreate(context, organization, dependencies)) return true;
  if (await handleMailboxPassword(context, dependencies)) return true;
  if (await handleMailboxAccess(context, dependencies)) return true;

  if (await handleSettingsGet(context, dependencies)) return true;
  if (await handleSettingsUpdate(context, dependencies)) return true;

  if (await handleAddressRoutesGet(context, organization, addressRouteRepository)) return true;
  if (await handleAddressRoutesPost(context, organization, addressRouteRepository, dependencies)) return true;

  if (await handleBackupList(context, dependencies)) return true;
  if (await handleBackupCreate(context, dependencies)) return true;
  if (await handleBackupDelete(context, dependencies)) return true;
  if (await handleBackupRestore(context, dependencies)) return true;
  if (await handleBackupStorageKeyDownload(context, dependencies)) return true;

  if (await handleCertificateGet(context, dependencies)) return true;
  if (await handleCertificateReplace(context, dependencies)) return true;
  if (await handleAcmeIssue(context, dependencies)) return true;
  if (await handleAcmeRenew(context, dependencies)) return true;

  if (!personalApiPath(pathName)) {
    throw new HttpError(404, "Not found");
  }

  requireAccount(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }

  if (await handleMailClientSettings(context, organization, dependencies, mailClientSettings)) return true;
  if (await handleMailboxEvents(context, dependencies)) return true;
  if (await handleAccountPassword(context, dependencies)) return true;
  if (await handleAccountOtpStart(context, dependencies)) return true;
  if (await handleAccountOtpConfirm(context, dependencies)) return true;
  if (await handleAccountOtpRemove(context, dependencies)) return true;
  if (await handleFolderList(context, dependencies)) return true;
  if (await handleSendMessage(context, organization, dependencies)) return true;
  if (await handleCreateDraft(context, organization, dependencies)) return true;

  const folderMatch = matchFolderRoute(pathName);
  if (!folderMatch) {
    throw new HttpError(404, "Not found");
  }

  return await handleFolderMessages(context, folderMatch, dependencies);
}