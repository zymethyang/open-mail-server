import path from "node:path";
import { readFile } from "node:fs/promises";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { storageKeyBytes } from "../../secureStorage/constants/storageCipher.js";
import { HttpError } from "../../httpError/index.js";
import {
  createStorageBackup,
  deleteStorageBackup,
  endRestore,
  isRestoreInProgress,
  listStorageBackups,
  restoreStorageBackup,
  tryBeginRestore
} from "../../backup/index.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import { sendJson, requireAdministrator, requireCsrfToken, requestIsMutating, textValue, scheduleProcessRestart, attachmentDownloadHeaders } from "./shared.js";

export async function handleBackupList(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Backup) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  sendJson(response, 200, { backups: await listStorageBackups(dependencies.configuration.storageDirectory) });
  return true;
}

export async function handleBackupCreate(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Backup) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (isRestoreInProgress()) {
    throw new HttpError(409, "A restore is already in progress");
  }
  const backupDirectory = await createStorageBackup(dependencies.configuration.storageDirectory);
  sendJson(response, 201, { backupName: path.basename(backupDirectory) });
  return true;
}

export async function handleBackupDelete(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "DELETE" || context.url.pathname !== ApiEndpoint.Backup) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (isRestoreInProgress()) {
    throw new HttpError(409, "A restore is already in progress");
  }
  const backupName = textValue(context.body.backupName).trim();
  try {
    await deleteStorageBackup(dependencies.configuration.storageDirectory, backupName);
  } catch (error) {
    if ((error as Error).message === "Choose a backup from the list") {
      throw new HttpError(400, "Choose a backup from the list");
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new HttpError(404, "That backup was not found");
    }
    throw error;
  }
  sendJson(response, 200, { deleted: true, backupName });
  return true;
}

export async function handleBackupRestore(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.BackupRestore) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!tryBeginRestore()) {
    throw new HttpError(409, "A restore is already in progress");
  }
  const backupName = textValue(context.body.backupName).trim();
  try {
    try {
      await restoreStorageBackup(dependencies.configuration.storageDirectory, backupName);
    } catch (error) {
      if ((error as Error).message === "Choose a backup from the list") {
        throw new HttpError(400, "Choose a backup from the list");
      }
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new HttpError(404, "That backup was not found");
      }
      throw error;
    }
    sendJson(response, 200, { restored: true, backupName, restarting: true });
    scheduleProcessRestart(response, dependencies.requestProcessRestart);
    return true;
  } finally {
    endRestore();
  }
}

export async function handleBackupStorageKeyDownload(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.BackupStorageKey) {
    return false;
  }
  const administrator = requireAdministrator(context);
  const keyFilePath = path.join(dependencies.configuration.storageDirectory, "storage-key");
  let keyFile: Buffer;
  try {
    keyFile = await readFile(keyFilePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new HttpError(404, "The storage key is not available");
    }
    throw error;
  }
  if (keyFile.length !== storageKeyBytes) {
    throw new HttpError(404, "The storage key is not available");
  }
  await dependencies.activityLogger.record({
    protocol: MailProtocol.Web,
    action: ActivityAction.Account,
    remoteAddress: request.socket.remoteAddress || "",
    mailboxAddress: administrator.address,
    senderAddress: "",
    recipientAddresses: [],
    subject: "",
    byteCount: 0,
    result: ActivityResult.Accepted,
    detail: "storage key downloaded"
  });
  response.writeHead(200, attachmentDownloadHeaders("storage-key", "application/octet-stream", keyFile.length));
  response.end(keyFile);
  return true;
}