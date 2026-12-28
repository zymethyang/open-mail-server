import { AccountRole } from "../../account/enums/accountRole.js";
import { HttpError } from "../../httpError/index.js";
import { openDomainKey } from "../../domainKey/index.js";
import { createDnsGuide, formatDnsGuideForTerminal } from "../utils/dnsGuide.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import { writeSessionCookie, connectionIsSecure, sendJson, textValue } from "./shared.js";

export async function mailClientSettings(
  dependencies: WebServerDependencies,
  company: OrganizationRecord
): Promise<{
  incomingHost: string;
  incomingPort: number;
  incomingSecurity: string;
  outgoingHost: string;
  outgoingPort: number;
  outgoingSecurity: string;
}> {
  const hostname = (await dependencies.serverName()) || company.domain;
  const incoming = dependencies.listenerStatus.find((item) => item.name === "IMAP" && item.security === "TLS");
  const outgoing = dependencies.listenerStatus.find((item) => item.name === "SMTP" && item.security === "STARTTLS");
  return {
    incomingHost: hostname,
    incomingPort: incoming?.port || dependencies.configuration.imapSecurePort,
    incomingSecurity: "TLS",
    outgoingHost: hostname,
    outgoingPort: outgoing?.port || dependencies.configuration.smtpSubmissionPort,
    outgoingSecurity: "STARTTLS"
  };
}

export async function hostingGuide(
  dependencies: WebServerDependencies,
  company: OrganizationRecord
): Promise<{
  publicHostname: string;
  domain: string;
  secureWeb: boolean;
  dns: unknown;
  zoneFile: string;
  clients: Awaited<ReturnType<typeof mailClientSettings>>;
}> {
  const hostname = (await dependencies.serverName()) || company.domain;
  const domainKey = await openDomainKey(dependencies.configuration.storageDirectory);
  const dnsGuide = createDnsGuide(company.domain, hostname, company.publicAddress, domainKey.recordValue, company.administratorAddress);
  return {
    publicHostname: hostname,
    domain: company.domain,
    secureWeb: dependencies.configuration.secureWeb,
    dns: dnsGuide.records,
    zoneFile: dnsGuide.zoneFile,
    clients: await mailClientSettings(dependencies, company)
  };
}

export async function handleBootstrap(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.Bootstrap) {
    return false;
  }
  const isAdministrator = context.account?.role === AccountRole.Administrator;
  const publicOrganization = organization
    ? isAdministrator
      ? organization
      : { domain: organization.domain, displayName: organization.displayName }
    : null;
  sendJson(response, 200, {
    productName: "Open Mail Server",
    needsSetup: !organization,
    configuredDomain: dependencies.configuration.configuredDomain,
    organization: publicOrganization,
    account: context.account,
    csrfToken: context.account ? (context.session?.csrfToken || "") : "",
    listeners: isAdministrator ? dependencies.listenerStatus : [],
    hosting: organization && isAdministrator ? await hostingGuide(dependencies, organization) : null
  });
  return true;
}

export async function handleSetup(
  context: ServerRequest,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "POST" || context.url.pathname !== ApiEndpoint.Setup) {
    return false;
  }
  const organization = await dependencies.organizationRepository.read();
  if (organization || (await dependencies.accountRepository.hasAccounts())) {
    throw new HttpError(409, "This server is already set up");
  }
  const domain = textValue(context.body.domain).trim().toLowerCase();
  const created = await dependencies.organizationRepository.create({
    domain,
    displayName: textValue(context.body.organizationName),
    requiredDomain: dependencies.configuration.configuredDomain,
    publicAddress: textValue(context.body.publicAddress),
    administratorAddress: textValue(context.body.address)
  });
  try {
    const account = await dependencies.accountRepository.createAccount({
      address: textValue(context.body.address),
      displayName: textValue(context.body.displayName),
      password: textValue(context.body.password),
      role: AccountRole.Administrator,
      domain: created.domain
    });
    await dependencies.messageRepository.ensureMailbox(account.address);
    const { identifier, csrfToken } = await dependencies.sessionRepository.create(account.address, account.role);
    writeSessionCookie(response, identifier, connectionIsSecure(request));
    try {
      const hosting = await hostingGuide(dependencies, created);
      console.log("");
      console.log(formatDnsGuideForTerminal(created.domain, hosting.zoneFile));
      console.log("");
    } catch (error) {
      console.error((error as Error).message);
    }
    sendJson(response, 201, { organization: created, account, csrfToken });
  } catch (error) {
    await dependencies.organizationRepository.remove();
    throw error;
  }
  return true;
}