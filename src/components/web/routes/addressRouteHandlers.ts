import { HttpError } from "../../httpError/index.js";
import { normalizeAddress } from "../../text/index.js";
import { AddressRouteRepository } from "../../addressRoute/index.js";
import type { OrganizationRecord } from "../../organization/interfaces/organizationRecord.js";
import type { ServerRequest } from "../interfaces/serverRequest.js";
import type { WebServerDependencies } from "./webDependencies.js";
import { ApiEndpoint } from "../enums/apiEndpoint.js";
import { sendJson, requireAdministrator, requireCsrfToken, requestIsMutating, textValue } from "./shared.js";

export async function handleAddressRoutesGet(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  addressRouteRepository: AddressRouteRepository
): Promise<boolean> {
  const { request, response } = context;
  if (request.method !== "GET" || context.url.pathname !== ApiEndpoint.AddressRoutes) {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!organization) {
    throw new HttpError(409, "Create the company first");
  }
  sendJson(response, 200, { companyDomain: organization.domain, routes: await addressRouteRepository.read() });
  return true;
}

export async function handleAddressRoutesPost(
  context: ServerRequest,
  organization: OrganizationRecord | null,
  addressRouteRepository: AddressRouteRepository,
  dependencies: WebServerDependencies
): Promise<boolean> {
  const { request, url } = context;
  if (!url.pathname.startsWith(ApiEndpoint.AddressRoutes) || request.method !== "POST") {
    return false;
  }
  requireAdministrator(context);
  if (requestIsMutating(request)) {
    requireCsrfToken(context);
  }
  if (!organization) {
    throw new HttpError(409, "Create the company first");
  }
  const removing = context.body.remove === true;
  const pathName = url.pathname;

  if (pathName === ApiEndpoint.AddressRouteAliases) {
    return handleAliasRoute(context, organization, addressRouteRepository, dependencies, removing);
  }
  if (pathName === ApiEndpoint.AddressRouteLists) {
    return handleListRoute(context, organization, addressRouteRepository, dependencies, removing);
  }
  if (pathName === ApiEndpoint.AddressRouteDomains) {
    return handleDomainRoute(context, organization, addressRouteRepository, removing);
  }
  if (pathName === ApiEndpoint.AddressRouteCatchAll) {
    return handleCatchAllRoute(context, organization, addressRouteRepository, dependencies, removing);
  }
  if (pathName === ApiEndpoint.AddressRouteBlocked) {
    return handleBlockedRoute(context, addressRouteRepository, removing);
  }

  throw new HttpError(404, "Not found");
}

async function handleAliasRoute(
  context: ServerRequest,
  organization: OrganizationRecord,
  addressRouteRepository: AddressRouteRepository,
  dependencies: WebServerDependencies,
  removing: boolean
): Promise<boolean> {
  const { response } = context;
  const address = normalizeAddress(textValue(context.body.address));
  const mailboxAddress = normalizeAddress(textValue(context.body.mailboxAddress));
  if (!removing && (await dependencies.accountRepository.exists(address))) {
    throw new HttpError(400, `${address} is already a mailbox`);
  }
  if (!removing && !(await dependencies.accountRepository.exists(mailboxAddress))) {
    throw new HttpError(400, `Mailbox ${mailboxAddress} does not exist`);
  }
  const routes = removing
    ? await addressRouteRepository.removeAlias(textValue(context.body.address))
    : await addressRouteRepository.addAlias({ address, mailboxAddress }, organization.domain);
  sendJson(response, removing ? 200 : 201, { routes });
  return true;
}

async function handleListRoute(
  context: ServerRequest,
  organization: OrganizationRecord,
  addressRouteRepository: AddressRouteRepository,
  dependencies: WebServerDependencies,
  removing: boolean
): Promise<boolean> {
  const { response } = context;
  const mailboxAddresses = String(textValue(context.body.mailboxAddresses))
    .split(/[,\s]+/)
    .map((addr) => normalizeAddress(addr))
    .filter(Boolean);
  if (!removing) {
    for (const mailboxAddress of mailboxAddresses) {
      if (!(await dependencies.accountRepository.exists(mailboxAddress))) {
        throw new HttpError(400, `Mailbox ${mailboxAddress} does not exist`);
      }
    }
  }
  const routes = removing
    ? await addressRouteRepository.removeList(textValue(context.body.address))
    : await addressRouteRepository.addList({ address: textValue(context.body.address), mailboxAddresses }, organization.domain);
  sendJson(response, removing ? 200 : 201, { routes });
  return true;
}

async function handleDomainRoute(
  context: ServerRequest,
  organization: OrganizationRecord,
  addressRouteRepository: AddressRouteRepository,
  removing: boolean
): Promise<boolean> {
  const { response } = context;
  const routes = removing
    ? await addressRouteRepository.removeDomain(textValue(context.body.domain))
    : await addressRouteRepository.addDomain(textValue(context.body.domain), organization.domain);
  sendJson(response, removing ? 200 : 201, { routes });
  return true;
}

async function handleCatchAllRoute(
  context: ServerRequest,
  organization: OrganizationRecord,
  addressRouteRepository: AddressRouteRepository,
  dependencies: WebServerDependencies,
  removing: boolean
): Promise<boolean> {
  const { response } = context;
  const mailboxAddress = normalizeAddress(textValue(context.body.mailboxAddress));
  if (!removing && !(await dependencies.accountRepository.exists(mailboxAddress))) {
    throw new HttpError(400, `Mailbox ${mailboxAddress} does not exist`);
  }
  const routes = removing
    ? await addressRouteRepository.removeCatchAll(textValue(context.body.domain))
    : await addressRouteRepository.addCatchAll({ domain: textValue(context.body.domain), mailboxAddress }, organization.domain);
  sendJson(response, removing ? 200 : 201, { routes });
  return true;
}

async function handleBlockedRoute(
  context: ServerRequest,
  addressRouteRepository: AddressRouteRepository,
  removing: boolean
): Promise<boolean> {
  const { response } = context;
  const routes = removing
    ? await addressRouteRepository.removeBlockedSender(textValue(context.body.value))
    : await addressRouteRepository.addBlockedSender(textValue(context.body.value));
  sendJson(response, removing ? 200 : 201, { routes });
  return true;
}