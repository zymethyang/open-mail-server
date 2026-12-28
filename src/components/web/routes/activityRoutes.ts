import { HttpError } from "../../httpError/index.js";
import { checkPublicPorts } from "../../publicPort/index.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import {
  sendJson,
  requireAdministrator,
  requireCsrfToken,
  requestIsMutating,
  textValue
} from "./shared.js";

export async function handleActivitySummary(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies,
  hostingGuide: (deps: WebServerDependencies, company: OrganizationRecord) => Promise<unknown>
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.ActivitySummary) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const days = await dependencies.activityLogger.dailyCounts(14);
  const queued = await dependencies.deliveryService.queuedCount();
  const attentionEvents = await dependencies.activityLogger.attentionEvents();
  const publicPorts = await checkPublicPorts(
    organization?.publicAddress || "",
    dependencies.listenerStatus.map((listener) => listener.port),
    dependencies.configuration.host
  );
  sendJson(response, 200, {
    organization,
    days,
    queued,
    attention: attentionEvents.length + queued,
    mailboxCount: (await dependencies.accountRepository.listAccounts()).length,
    listeners: dependencies.listenerStatus,
    hosting: organization ? await hostingGuide(dependencies, organization) : null,
    publicPorts
  });
  return true;
}

export async function handleActivityAttention(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.ActivityAttention) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  sendJson(response, 200, {
    events: await dependencies.activityLogger.attentionEvents(),
    messages: await dependencies.deliveryService.listFailedEmail()
  });
  return true;
}

export async function handleActivityAttentionReset(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.ActivityAttentionReset) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const acknowledgedAt = await dependencies.activityLogger.acknowledgeAttention();
  sendJson(response, 200, { acknowledgedAt });
  return true;
}

export async function handleActivityLogs(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response, url } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Activity) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const events = await dependencies.activityLogger.query({
    protocol: url.searchParams.get("protocol") || "",
    result: url.searchParams.get("result") || "",
    search: url.searchParams.get("search") || "",
    limit: 200
  });
  sendJson(response, 200, { events });
  return true;
}

export async function handleFailedEmail(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.FailedEmail) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  sendJson(response, 200, { messages: await dependencies.deliveryService.listFailedEmail() });
  return true;
}

export async function handleFailedEmailResend(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.FailedEmailResend) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!Array.isArray(context.body.identifiers)) {
    throw new HttpError(400, "Choose the failed email to resend");
  }
  const identifiers = context.body.identifiers.map((value) => textValue(value).trim()).filter(Boolean);
  sendJson(response, 200, await dependencies.deliveryService.resendFailedEmail(identifiers));
  return true;
}