import { ApiEndpoint } from "../../enums/apiEndpoint.js";
import { ServerPort } from "../../enums/serverPort.js";
import { requestJson } from "../../http/jsonClient.js";
import type { ActivitySummary, ServerSettings } from "../../interfaces/models.js";
import type { Page } from "../../interfaces/page.js";
import { applicationState } from "../../state/applicationState.js";
import { element } from "../../utils/element.js";
import { escapeHtml } from "../../utils/escapeHtml.js";
import { errorMessage } from "../../utils/errorMessage.js";
import { clearFormErrors, replaceMainContent, showFormError } from "../../utils/formFeedback.js";
import { currentRouteGeneration } from "../../state/routeGeneration.js";
import { fold } from "../../utils/presentation.js";
import { bindDnsRecordCopies, listenerList, renderDnsRecords } from "../overview/hosting.js";
import {
  certificateMarkupForPage,
  bindCertificateCard
} from "./certificateSection.js";
import {
  backupMarkupForPage,
  bindBackupCard
} from "./backupSection.js";

function relaySelection(): { port: number; security: string } {
  if (element<HTMLSelectElement>("#settings-relay-port").value === "465") {
    return { port: 465, security: "tls" };
  }
  return { port: 587, security: "starttls" };
}

function settingsRequestBody(): string {
  const relay = relaySelection();
  return JSON.stringify({
    relay: {
      enabled: element<HTMLInputElement>("#settings-relay-enabled").checked,
      host: element<HTMLInputElement>("#settings-relay-host").value,
      port: relay.port,
      security: relay.security,
      username: element<HTMLInputElement>("#settings-relay-username").value,
      password: element<HTMLInputElement>("#settings-relay-password").value
    },
    limits: {
      maximumMessageBytes: Number(element<HTMLInputElement>("#settings-message-megabytes").value) * 1024 * 1024,
      mailboxQuotaBytes: Number(element<HTMLInputElement>("#settings-quota-megabytes").value) * 1024 * 1024,
      maximumUnauthenticatedConnections: Number(element<HTMLInputElement>("#settings-connection-limit").value),
      maximumUnauthenticatedMessages: Number(element<HTMLInputElement>("#settings-message-limit").value)
    }
  });
}

function settingsErrorField(message: string): string {
  if (message.includes("port") || message.includes("Port") || message.includes("STARTTLS") || message.includes("TLS")) {
    return "settings-relay-port";
  }
  return "settings-relay-host";
}

async function saveSettings(): Promise<void> {
  const settingsForm = element<HTMLFormElement>("#settings-form");
  const settingsSummary = element<HTMLElement>("#settings-summary");
  settingsSummary.className = "error-summary";
  clearFormErrors(settingsForm, settingsSummary);
  try {
    await requestJson(ApiEndpoint.Settings, { method: "PUT", body: settingsRequestBody() });
    await renderSettings(true);
  } catch (error) {
    const message = errorMessage(error);
    const field = settingsErrorField(message);
    element<HTMLDetailsElement>("#settings-outgoing-relay").open = true;
    showFormError(settingsForm, settingsSummary, message, field);
  }
}

async function renderSettings(saved = false): Promise<void> {
  const generation = currentRouteGeneration();
  const [payload, summary, backupsPayload] = await Promise.all([
    requestJson<{ settings: ServerSettings }>(ApiEndpoint.Settings),
    requestJson<ActivitySummary>(ApiEndpoint.ActivitySummary),
    requestJson<{ backups: string[] }>(ApiEndpoint.Backup)
  ]);
  if (applicationState.bootstrap) {
    applicationState.bootstrap.hosting = summary.hosting;
  }
  const settings = payload.settings;
  const relay = settings.relay;
  const secureRelaySelected = relay.port === ServerPort.SmtpSecure && relay.security === "tls";
  const limits = settings.limits;
  const messageMegabytes = limits ? Math.round(limits.maximumMessageBytes / (1024 * 1024)) : 25;
  const quotaMegabytes = limits ? Math.round(limits.mailboxQuotaBytes / (1024 * 1024)) : 1024;
  const savedNotice = saved
    ? `<div class="notice"><h2>Settings saved</h2><p>Storage limits and the relay apply now.</p></div>`
    : "";
  replaceMainContent(`
    <header class="page-header"><div><p class="eyebrow">Configuration</p><h1>Settings</h1></div></header>
    ${savedNotice}
    ${certificateMarkupForPage()}
    ${renderDnsRecords(summary.hosting)}
    <form id="settings-form" class="card">
      <div id="settings-summary" class="error-summary" tabindex="-1" hidden></div>
      ${fold(
        "Storage limits",
        `<label for="settings-message-megabytes">Maximum message size in megabytes</label>
      <input id="settings-message-megabytes" type="number" min="1" max="48" value="${messageMegabytes}">
      <label for="settings-quota-megabytes">Mailbox quota in megabytes</label>
      <input id="settings-quota-megabytes" type="number" min="1" value="${quotaMegabytes}">
      <label for="settings-connection-limit">Unauthenticated mail connections</label>
      <input id="settings-connection-limit" type="number" min="1" max="500" value="${limits?.maximumUnauthenticatedConnections ?? 20}">
      <label for="settings-message-limit">Unauthenticated messages per connection</label>
      <input id="settings-message-limit" type="number" min="1" max="1000" value="${limits?.maximumUnauthenticatedMessages ?? 20}">`,
        false,
        "settings-storage-limits"
      )}
      ${fold(
        `Outgoing relay<span class="fold-status">${relay.enabled ? "On" : "Off"}</span>`,
        `<label class="choice" for="settings-relay-enabled"><input id="settings-relay-enabled" type="checkbox" ${relay.enabled ? "checked" : ""}> Send external mail through a relay</label>
      <label for="settings-relay-host">Relay host</label>
      <input id="settings-relay-host" value="${escapeHtml(relay.host)}" placeholder="smtp.example.net">
      <label for="settings-relay-port">Port</label>
      <select id="settings-relay-port">
        <option value="${ServerPort.SmtpSubmission}" ${secureRelaySelected ? "" : "selected"}>${ServerPort.SmtpSubmission} STARTTLS</option>
        <option value="${ServerPort.SmtpSecure}" ${secureRelaySelected ? "selected" : ""}>${ServerPort.SmtpSecure} TLS</option>
      </select>
      <label for="settings-relay-username">Username</label>
      <input id="settings-relay-username" value="${escapeHtml(relay.username)}" autocomplete="off">
      <label for="settings-relay-password">Password</label>
      <input id="settings-relay-password" type="password" autocomplete="new-password" placeholder="${relay.passwordSaved ? "Saved. Enter a new password to replace it." : ""}">`,
        relay.enabled,
        "settings-outgoing-relay"
      )}
      <div class="form-actions"><button class="primary-button" type="submit">Save settings</button></div>
    </form>
    ${backupMarkupForPage()}
    ${fold("Listeners", listenerList(summary.listeners, summary.publicPorts), false, "settings-listeners")}`, generation, currentRouteGeneration());  if (generation !== currentRouteGeneration()) {
    return;
  }
  element<HTMLFormElement>("#settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void saveSettings();
  });
  bindCertificateCard();
  bindBackupCard(backupsPayload.backups || []);
  bindDnsRecordCopies();
}

export const settingsPage: Page = {
  matches(route, role) {
    return route.startsWith("settings") && role === "administrator";
  },
  async render() {
    await renderSettings();
  }
};