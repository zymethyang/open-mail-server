import { ActivityAction } from "../../activity/enums/activityAction.js";
import { ActivityResult } from "../../activity/enums/activityResult.js";
import { MailProtocol } from "../../protocol/enums/mailProtocol.js";
import { HttpError } from "../../httpError/index.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import { sendJson, requireAdministrator, requireCsrfToken, requestIsMutating, textValue } from "./shared.js";

export async function handleCertificateGet(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Certificate) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const settings = await dependencies.settingsRepository.read();
  const company = await dependencies.organizationRepository.read();
  sendJson(response, 200, {
    certificate: await dependencies.readCertificate(),
    acmeHostname: settings.publicHostname || company?.domain || "",
    administratorEmail: company?.administratorAddress || ""
  });
  return true;
}

export async function handleCertificateReplace(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Certificate) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  const certificate = await dependencies.replaceCertificate(
    textValue(context.body.certificate),
    textValue(context.body.privateKey),
    textValue(context.body.intermediateCertificates)
  );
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
    detail: "certificate replaced"
  });
  sendJson(response, 200, { certificate });
  return true;
}

export async function handleAcmeIssue(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.CertificateAcmeIssue) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!dependencies.issueAcmeCertificate) {
    throw new HttpError(503, "Let's Encrypt is not available on this server");
  }
  try {
    const certificate = await dependencies.issueAcmeCertificate();
    const settings = await dependencies.settingsRepository.read();
    const company = await dependencies.organizationRepository.read();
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
      detail: "lets encrypt certificate issued"
    });
    sendJson(response, 200, {
      certificate,
      acmeHostname: settings.publicHostname || company?.domain || "",
      administratorEmail: company?.administratorAddress || ""
    });
    return true;
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode || 400;
    throw new HttpError(statusCode, (error as Error).message || "Let's Encrypt could not issue the certificate");
  }
}

export async function handleAcmeRenew(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.CertificateAcmeRenew) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!dependencies.renewAcmeCertificate) {
    throw new HttpError(503, "Let's Encrypt is not available on this server");
  }
  try {
    const certificate = await dependencies.renewAcmeCertificate();
    const settings = await dependencies.settingsRepository.read();
    const company = await dependencies.organizationRepository.read();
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
      detail: "lets encrypt certificate renewed"
    });
    sendJson(response, 200, {
      certificate,
      acmeHostname: settings.publicHostname || company?.domain || "",
      administratorEmail: company?.administratorAddress || ""
    });
    return true;
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode || 400;
    throw new HttpError(statusCode, (error as Error).message || "Let's Encrypt could not renew the certificate");
  }
}