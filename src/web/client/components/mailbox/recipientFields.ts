import { element } from "../../utils/element.js";
import { escapeHtml } from "../../utils/escapeHtml.js";
import { clearFormErrors } from "../../utils/formFeedback.js";

const recipientAddressPattern = /^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*[a-z0-9-]+$/i;

function normalizeRecipient(value: string): string {
  const text = value.trim();
  const wrapped = text.match(/<([^<>]+)>/);
  return (wrapped ? wrapped[1] : text).trim().toLowerCase();
}

function recipientPieces(text: string): string[] {
  const pattern = /(?:[^<>,;\s]+(?:\s+[^<>,;\s]+)*\s*)?<[^<>]+>|[^<>,;\s]+/g;
  return (text.match(pattern) || []).map((token) => normalizeRecipient(token)).filter(Boolean);
}

function validRecipient(address: string): boolean {
  return address.length <= 254 && recipientAddressPattern.test(address);
}

function listedRecipients(field: HTMLElement): string[] {
  return [...field.querySelectorAll<HTMLElement>(".address-chip")]
    .map((chip) => chip.dataset.address || "")
    .filter(Boolean);
}

function paintRecipientField(field: HTMLElement, addresses: string[]): void {
  const input = field.querySelector<HTMLInputElement>("input");
  if (!input) {
    return;
  }
  field.querySelectorAll(".address-chip").forEach((chip) => chip.remove());
  for (const address of addresses) {
    const chip = document.createElement("span");
    chip.className = "address-chip";
    chip.dataset.address = address;
    const label = document.createElement("span");
    label.textContent = address;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "address-chip-remove";
    remove.setAttribute("aria-label", `Remove ${address}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      chip.remove();
      input.focus();
    });
    chip.append(label, remove);
    field.insertBefore(chip, input);
  }
}

export function showComposeProblem(message: string, fieldId = ""): void {
  const summary = element<HTMLElement>("#compose-summary");
  const form = element<HTMLFormElement>("#compose-panel");
  clearFormErrors(form, summary);
  summary.hidden = false;
  summary.innerHTML = `<h2>There is a problem</h2><p>${escapeHtml(message)}</p>`;
  const field = fieldId ? form.querySelector<HTMLElement>(`#${fieldId}`) : null;
  if (!field) {
    summary.focus();
    return;
  }
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", "compose-summary");
  field.focus();
}

function commitRecipientField(field: HTMLElement, reportError: boolean): boolean {
  const input = field.querySelector<HTMLInputElement>("input");
  if (!input) {
    return true;
  }
  const pieces = recipientPieces(input.value);
  if (!pieces.length) {
    return true;
  }
  const invalid = pieces.find((address) => !validRecipient(address)) || "";
  const summary = element<HTMLElement>("#compose-summary");
  const form = element<HTMLFormElement>("#compose-panel");
  if (invalid) {
    if (reportError) {
      showComposeProblem(`${invalid} is not a valid email address.`, input.id);
    }
    return false;
  }
  clearFormErrors(form, summary);
  const addresses = listedRecipients(field);
  for (const address of pieces) {
    if (!addresses.includes(address)) {
      addresses.push(address);
    }
  }
  paintRecipientField(field, addresses);
  input.value = "";
  return true;
}

export function committedRecipients(fieldIdentifier: string): string[] | null {
  const field = element<HTMLElement>(fieldIdentifier);
  if (!commitRecipientField(field, true)) {
    return null;
  }
  return listedRecipients(field);
}

export function bindRecipientField(fieldIdentifier: string, initial: string): void {
  const field = element<HTMLElement>(fieldIdentifier);
  const input = field.querySelector<HTMLInputElement>("input");
  if (!input) {
    return;
  }
  const addresses: string[] = [];
  for (const address of recipientPieces(initial)) {
    if (validRecipient(address) && !addresses.includes(address)) {
      addresses.push(address);
    }
  }
  paintRecipientField(field, addresses);
  field.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }
    input.focus();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "," || event.key === ";") {
      event.preventDefault();
      commitRecipientField(field, true);
      return;
    }
    if (event.key === " " && input.value.trim()) {
      event.preventDefault();
      commitRecipientField(field, true);
      return;
    }
    if (event.key === "Backspace" && !input.value) {
      const chips = field.querySelectorAll(".address-chip");
      chips.item(chips.length - 1)?.remove();
    }
  });
  input.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") || "";
    if (!/[;,\s]/.test(text)) {
      return;
    }
    event.preventDefault();
    input.value = `${input.value}${text}`;
    commitRecipientField(field, true);
  });
  input.addEventListener("blur", () => {
    commitRecipientField(field, true);
  });
}