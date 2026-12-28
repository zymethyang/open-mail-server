import { requestJson, startWebConsole, type RunningWebConsole } from "../../../support/webConsole.js";

export interface WebApiTestState {
  consoleServer: RunningWebConsole;
  administratorCookie: string;
  memberCookie: string;
}

export async function replayStateThroughTest2(): Promise<WebApiTestState> {
  const consoleServer = await startWebConsole();

  const setup = await requestJson(consoleServer.baseUrl, "POST", "/api/setup", {
    organizationName: "Acme",
    domain: "acme.test",
    publicAddress: "203.0.113.10",
    displayName: "Ada Admin",
    address: "ada@acme.test",
    password: "correct-horse"
  });
  let administratorCookie = setup.cookieHeader;

  await requestJson(
    consoleServer.baseUrl,
    "POST",
    "/api/admin/mailboxes",
    { address: "bea@acme.test", displayName: "Bea Member", password: "member-horse" },
    administratorCookie
  );
  const memberSignIn = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
    address: "bea@acme.test",
    password: "member-horse"
  });
  const memberCookie = memberSignIn.cookieHeader;

  await requestJson(consoleServer.baseUrl, "DELETE", "/api/session", undefined, administratorCookie);
  const restored = await requestJson(consoleServer.baseUrl, "POST", "/api/session", {
    address: "ada@acme.test",
    password: "correct-horse"
  });
  administratorCookie = restored.cookieHeader;

  return { consoleServer, administratorCookie, memberCookie };
}

export async function replayStateThroughTest3(): Promise<WebApiTestState> {
  const state = await replayStateThroughTest2();

  const changed = await requestJson(
    state.consoleServer.baseUrl,
    "POST",
    "/api/account/password",
    { currentPassword: "correct-horse", password: "another-horse" },
    state.administratorCookie
  );
  const administratorCookie = changed.cookieHeader;

  await requestJson(
    state.consoleServer.baseUrl,
    "POST",
    "/api/admin/mailboxes/password",
    { address: "bea@acme.test", password: "changed-horse" },
    administratorCookie
  );
  const memberAgain = await requestJson(state.consoleServer.baseUrl, "POST", "/api/session", {
    address: "bea@acme.test",
    password: "changed-horse"
  });

  return { consoleServer: state.consoleServer, administratorCookie, memberCookie: memberAgain.cookieHeader };
}