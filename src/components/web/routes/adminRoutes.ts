import { RelaySecurity } from "../../settings/enums/relaySecurity.js";
import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import { sendJson, requireAdministrator, requireCsrfToken, requestIsMutating, textValue, limitsFromBody } from "./shared.js";

export async function handleSettingsGet(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Settings) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const settings = await dependencies.settingsRepository.read();
  sendJson(response, 200, { settings: dependencies.settingsRepository.present(settings) });
  return true;
}

export async function handleSettingsUpdate(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "PUT" || context.url.pathname !== ApiEndpoint.Settings) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const relay = context.body.relay;
  const relayRecord = relay && typeof relay === "object" ? (relay as Record<string, unknown>) : {};
  const settings = await dependencies.settingsRepository.update({
    publicHostname: context.body.publicHostname === undefined ? undefined : textValue(context.body.publicHostname),
    relay: {
      enabled: relayRecord.enabled === true,
      host: textValue(relayRecord.host),
      port: Number(relayRecord.port),
      username: textValue(relayRecord.username),
      password: textValue(relayRecord.password),
      security: textValue(relayRecord.security) as RelaySecurity
    },
    secureWeb: context.body.secureWeb === undefined ? undefined : context.body.secureWeb === true,
    limits: limitsFromBody(context.body.limits)
  });
  await dependencies.activityLogger.record({
    protocol: MailProtocol.Web,
    action: ActivityAction.Account,
    remoteAddress: request.socket.remoteAddress || "",
    mailboxAddress: context.account?.address || "",
    senderAddress: "",
    recipientAddresses: [],
    subject: "",
    byteCount: 0,
    result: ActivityResult.Accepted,
    detail: settings.relay.enabled ? "mail relay enabled" : "server settings saved"
  });
  sendJson(response, 200, { settings });
  return true;
}