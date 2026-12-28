import { ApiEndpoint } from "../../enums/apiEndpoint.js";
import { requestJson } from "../../http/jsonClient.js";
import type { CertificateDescription } from "../../interfaces/models.js";
import { element } from "../../utils/element.js";
import { escapeHtml } from "../../utils/escapeHtml.js";
import { errorMessage } from "../../utils/errorMessage.js";
import { clearFormErrors, showFormError } from "../../utils/formFeedback.js";

function presentCertificateDate(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }
  return new Date(parsed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function certificateKind(certificate: CertificateDescription): string {
  if (certificate.acmeManaged) {
    return "Let’s Encrypt";
  }
  if (certificate.selfSigned) {
    return "Self-signed";
  }
  const intermediateCount = certificate.intermediateCount || 0;
  if (intermediateCount === 1) {
    return "Issued by a certificate authority, with intermediate";
  }
  if (intermediateCount > 1) {
    return `Issued by a certificate authority, with ${intermediateCount} intermediates`;
  }
  return "Issued by a certificate authority";
}

function certificateRenewalHint(certificate: CertificateDescription): string {
  if (!certificate.renewalRequired) {
    return "";
  }
  const days = certificate.daysRemaining ?? 0;
  if (certificate.acmeManaged) {
    return `<p class="hint">Expires in ${days} days. Renew with Let’s Encrypt before it expires.</p>`;
  }
  if (certificate.selfSigned) {
    return `<p class="hint">Expires in ${days} days. Self-signed renews automatically; uploaded certificates need a new file.</p>`;
  }
  return `<p class="hint">Expires in ${days} days. Upload a new certificate before it expires.</p>`;
}

function certificateMarkup(certificate: CertificateDescription): string {
  const names = certificate.names && certificate.names.length ? certificate.names.join(", ") : "None listed";
  return `<dl class="record-list">
    <div><dt>Subject</dt><dd>${escapeHtml(certificate.subject)}</dd></div>
    <div><dt>Issuer</dt><dd>${escapeHtml(certificate.issuer)}</dd></div>
    <div><dt>Names</dt><dd>${escapeHtml(names)}</dd></div>
    <div><dt>Valid from</dt><dd>${escapeHtml(presentCertificateDate(certificate.validFrom))}</dd></div>
    <div><dt>Valid until</dt><dd>${escapeHtml(presentCertificateDate(certificate.validUntil))}</dd></div>
    <div><dt>Kind</dt><dd>${escapeHtml(certificateKind(certificate))}</dd></div>
  </dl>${certificateRenewalHint(certificate)}`;
}

function acmeButtonLabel(acmeManaged: boolean): string {
  return acmeManaged ? "Renew Let’s Encrypt certificate" : "Get Let’s Encrypt certificate";
}

function certificateModeValue(): "upload" | "lets-encrypt" {
  const selected = document.querySelector<HTMLInputElement>('input[name="certificate-mode"]:checked');
  return selected?.value === "lets-encrypt" ? "lets-encrypt" : "upload";
}

export function applyCertificateModePanels(mode: "upload" | "lets-encrypt"): void {
  const uploadPanel = element<HTMLElement>("#certificate-mode-upload-panel");
  const letsEncryptPanel = element<HTMLElement>("#certificate-mode-lets-encrypt-panel");
  uploadPanel.hidden = mode !== "upload";
  letsEncryptPanel.hidden = mode !== "lets-encrypt";
}

export function selectCertificateMode(mode: "upload" | "lets-encrypt"): void {
  const uploadInput = element<HTMLInputElement>("#certificate-mode-upload");
  const letsEncryptInput = element<HTMLInputElement>("#certificate-mode-lets-encrypt");
  uploadInput.checked = mode === "upload";
  letsEncryptInput.checked = mode === "lets-encrypt";
  applyCertificateModePanels(mode);
}

function updateLetsEncryptContext(hostname: string, email: string): void {
  element("#certificate-acme-hostname").textContent = hostname
    ? `We\u2019ll get a certificate for ${hostname}.`
    : "We\u2019ll get a certificate for this server\u2019s public name.";
  element("#certificate-acme-contact").textContent = email
    ? `Contact for Let\u2019s Encrypt: ${email}.`
    : "Contact for Let\u2019s Encrypt: the administrator email.";
}

function readTextFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result || "")));
    reader.addEventListener("error", () => reject(new Error("The file could not be read")));
    reader.readAsText(file);
  });
}

export function certificateMarkupForPage(): string {
  return `<section class="card stack-card" id="certificate-card">
      <h2>Certificate</h2>
      <div id="certificate-summary" class="error-summary" tabindex="-1" hidden></div>
      <div id="certificate-details"><p class="hint">Loading the current certificate.</p></div>
      <p class="hint">The web console and mail listeners use this certificate.</p>
      <fieldset id="certificate-mode" class="certificate-mode">
        <legend>How do you want to manage the certificate?</legend>
        <label class="choice" for="certificate-mode-upload"><input id="certificate-mode-upload" type="radio" name="certificate-mode" value="upload" checked> Upload your own certificate</label>
        <label class="choice" for="certificate-mode-lets-encrypt"><input id="certificate-mode-lets-encrypt" type="radio" name="certificate-mode" value="lets-encrypt"> Let’s Encrypt</label>
      </fieldset>
      <div id="certificate-mode-upload-panel" class="certificate-mode-panel">
        <p class="hint">Upload your PEM certificate and private key. Add intermediates if you have them. Mail and the web console use it right away.</p>
        <div class="form-actions">
          <button id="certificate-upload-button" class="primary-button" type="button">Upload certificate</button>
        </div>
      </div>
      <div id="certificate-mode-lets-encrypt-panel" class="certificate-mode-panel" hidden>
        <p class="hint" id="certificate-acme-hostname">We’ll get a certificate for this server’s public name.</p>
        <p class="hint">Let’s Encrypt checks this over port 80. Point its DNS at this server and open port 80.</p>
        <p class="hint" id="certificate-acme-contact">Contact for Let’s Encrypt: the administrator email.</p>
        <p class="hint">Local names (localhost, .test, 127.0.0.1) can’t be issued one.</p>
        <div class="form-actions">
          <button id="certificate-acme-button" class="primary-button" type="button">Get Let’s Encrypt certificate</button>
        </div>
      </div>
    </section>
    <dialog id="certificate-dialog" class="modal" aria-labelledby="certificate-dialog-title">
      <form id="certificate-form">
        <h2 id="certificate-dialog-title">Upload certificate</h2>
        <div id="certificate-dialog-summary" class="error-summary" tabindex="-1" hidden></div>
        <label for="certificate-file">Certificate file</label>
        <input id="certificate-file" type="file" accept=".pem,.crt,.cer">
        <label for="certificate-chain-file">Intermediate certificates</label>
        <input id="certificate-chain-file" type="file" accept=".pem,.crt,.cer,.ca-bundle">
        <label for="private-key-file">Private key file</label>
        <input id="private-key-file" type="file" accept=".pem,.key">
        <p class="hint">Upload the PEM certificate and private key. Add the intermediate file if you have one. Mail and the web console use them immediately.</p>
        <div class="form-actions">
          <button id="certificate-cancel" class="quiet-button" type="button">Cancel</button>
          <button class="primary-button" type="submit">Upload</button>
        </div>
      </form>
    </dialog>
    <dialog id="certificate-acme-dialog" class="modal" aria-labelledby="certificate-acme-dialog-title">
      <h2 id="certificate-acme-dialog-title">Get a Let’s Encrypt certificate?</h2>
      <p id="certificate-acme-body-1">We’ll get a certificate for this server’s public name from Let’s Encrypt.</p>
      <p id="certificate-acme-body-2">Before you continue, point that DNS name at this server and make sure port 80 is open and reachable from the internet.</p>
      <p id="certificate-acme-body-3">Contact for Let’s Encrypt: the administrator email.</p>
      <p id="certificate-acme-body-4">Local names (localhost, .test, 127.0.0.1) can’t be issued one.</p>
      <div class="form-actions">
        <button id="certificate-acme-cancel" class="quiet-button" type="button">Cancel</button>
        <button id="certificate-acme-confirm" class="primary-button" type="button">Continue</button>
      </div>
    </dialog>`;
}

export function bindCertificateCard(): void {
  const summary = element<HTMLElement>("#certificate-summary");
  const dialog = element<HTMLDialogElement>("#certificate-dialog");
  const dialogSummary = element<HTMLElement>("#certificate-dialog-summary");
  const acmeDialog = element<HTMLDialogElement>("#certificate-acme-dialog");
  const acmeButton = element<HTMLButtonElement>("#certificate-acme-button");
  let acmeManaged = false;
  let acmeHostname = "";
  let administratorEmail = "";
  document.querySelectorAll<HTMLInputElement>('input[name="certificate-mode"]').forEach((input) => {
    input.addEventListener("change", () => {
      applyCertificateModePanels(certificateModeValue());
    });
  });
  requestJson<{ certificate: CertificateDescription; acmeHostname?: string; administratorEmail?: string }>(ApiEndpoint.Certificate)
    .then((payload) => {
      acmeManaged = Boolean(payload.certificate.acmeManaged);
      acmeHostname = payload.acmeHostname || "";
      administratorEmail = payload.administratorEmail || "";
      element("#certificate-details").innerHTML = certificateMarkup(payload.certificate);
      acmeButton.textContent = acmeButtonLabel(acmeManaged);
      updateLetsEncryptContext(acmeHostname, administratorEmail);
      selectCertificateMode(acmeManaged ? "lets-encrypt" : "upload");
    })
    .catch((error: unknown) => {
      summary.hidden = false;
      summary.className = "error-summary";
      summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
    });
  element<HTMLButtonElement>("#certificate-upload-button").addEventListener("click", () => {
    element<HTMLFormElement>("#certificate-form").reset();
    dialogSummary.className = "error-summary";
    clearFormErrors(element("#certificate-form"), dialogSummary);
    dialog.showModal();
  });
  element<HTMLButtonElement>("#certificate-cancel").addEventListener("click", () => {
    dialog.close();
  });
  acmeButton.addEventListener("click", () => {
    const title = element("#certificate-acme-dialog-title");
    title.textContent = acmeManaged ? "Renew the Let’s Encrypt certificate?" : "Get a Let’s Encrypt certificate?";
    element("#certificate-acme-body-1").textContent =
      `We’ll get a certificate for ${acmeHostname || "this server’s public name"} from Let’s Encrypt.`;
    element("#certificate-acme-body-3").textContent = administratorEmail
      ? `Contact for Let’s Encrypt: ${administratorEmail}.`
      : "Contact for Let’s Encrypt: the administrator email.";
    acmeDialog.showModal();
  });
  element<HTMLButtonElement>("#certificate-acme-cancel").addEventListener("click", () => {
    acmeDialog.close();
  });
  element<HTMLButtonElement>("#certificate-acme-confirm").addEventListener("click", () => {
    acmeDialog.close();
    const renewing = acmeManaged;
    summary.className = "notice";
    summary.hidden = false;
    summary.innerHTML = "<h2>Requesting certificate</h2><p>Talking to Let’s Encrypt. This can take a short time.</p>";
    summary.focus();
    acmeButton.disabled = true;
    const endpoint = renewing ? ApiEndpoint.CertificateAcmeRenew : ApiEndpoint.CertificateAcmeIssue;
    void requestJson<{ certificate: CertificateDescription; acmeHostname?: string; administratorEmail?: string }>(endpoint, {
      method: "POST",
      body: "{}"
    })
      .then((payload) => {
        acmeManaged = Boolean(payload.certificate.acmeManaged);
        if (payload.acmeHostname) {
          acmeHostname = payload.acmeHostname;
        }
        if (payload.administratorEmail) {
          administratorEmail = payload.administratorEmail;
        }
        acmeButton.textContent = acmeButtonLabel(acmeManaged);
        updateLetsEncryptContext(acmeHostname, administratorEmail);
        selectCertificateMode(acmeManaged ? "lets-encrypt" : "upload");
        element("#certificate-details").innerHTML = certificateMarkup(payload.certificate);
        summary.className = "notice";
        summary.hidden = false;
        summary.innerHTML = renewing
          ? "<h2>Let’s Encrypt certificate renewed</h2><p>Mail and the web console use this certificate now.</p>"
          : "<h2>Let’s Encrypt certificate ready</h2><p>Mail and the web console use this certificate now.</p>";
        summary.focus();
      })
      .catch((error: unknown) => {
        summary.className = "error-summary";
        summary.hidden = false;
        summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(errorMessage(error))}</p>`;
        summary.focus();
      })
      .finally(() => {
        acmeButton.disabled = false;
      });
  });
  element<HTMLFormElement>("#certificate-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    dialogSummary.className = "error-summary";
    clearFormErrors(form, dialogSummary);
    const certificateFile = element<HTMLInputElement>("#certificate-file").files?.[0];
    const privateKeyFile = element<HTMLInputElement>("#private-key-file").files?.[0];
    const intermediateFile = element<HTMLInputElement>("#certificate-chain-file").files?.[0];
    if (!certificateFile || !privateKeyFile) {
      showFormError(form, dialogSummary, "Choose both the certificate and the private key.", certificateFile ? "private-key-file" : "certificate-file");
      return;
    }
    try {
      const [certificate, privateKey, intermediateCertificates] = await Promise.all([
        readTextFile(certificateFile),
        readTextFile(privateKeyFile),
        intermediateFile ? readTextFile(intermediateFile) : Promise.resolve("")
      ]);
      const payload = await requestJson<{ certificate: CertificateDescription }>(ApiEndpoint.Certificate, {
        method: "POST",
        body: JSON.stringify({ certificate, privateKey, intermediateCertificates })
      });
      acmeManaged = Boolean(payload.certificate.acmeManaged);
      acmeButton.textContent = acmeButtonLabel(acmeManaged);
      selectCertificateMode(acmeManaged ? "lets-encrypt" : "upload");
      element("#certificate-details").innerHTML = certificateMarkup(payload.certificate);
      form.reset();
      dialog.close();
      summary.className = "notice";
      summary.hidden = false;
      summary.innerHTML = "<h2>Certificate uploaded</h2><p>New mail and web connections use this certificate.</p>";
      summary.focus();
    } catch (error) {
      showFormError(form, dialogSummary, errorMessage(error), "certificate-file");
    }
  });
}