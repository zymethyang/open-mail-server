import { ApiEndpoint } from "../../enums/apiEndpoint.js";
import { MailFolderName } from "../../enums/mailFolderName.js";
import { requestJson } from "../../http/jsonClient.js";
import type { ComposeDraft, ComposerAttachment } from "../../interfaces/models.js";
import { applicationState } from "../../state/applicationState.js";
import { element, optionalElement } from "../../utils/element.js";
import { escapeHtml } from "../../utils/escapeHtml.js";
import { errorMessage } from "../../utils/errorMessage.js";
import { clearFormErrors } from "../../utils/formFeedback.js";
import { mailboxActions } from "./actions.js";
import {
  showComposeProblem,
  committedRecipients,
  bindRecipientField
} from "./recipientFields.js";
import { composeFormHtml } from "./composeForm.js";

function keepComposerSelection(event: Event): void {
  event.preventDefault();
  rememberComposerSelection();
}

export function bindComposerSelection(): void {
  document.addEventListener("selectionchange", () => {
    const editor = optionalElement<HTMLElement>("#compose-editor");
    const selection = window.getSelection();
    if (!editor || editor.hidden || !selection || selection.rangeCount === 0) {
      return;
    }
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) {
      return;
    }
    if (range.collapsed && applicationState.composerRange && !applicationState.composerRange.collapsed) {
      return;
    }
    applicationState.composerRange = range.cloneRange();
    markFormatButtons();
  });
}

function rememberComposerSelection(): void {
  const editor = optionalElement<HTMLElement>("#compose-editor");
  const selection = window.getSelection();
  if (!editor || !selection || selection.rangeCount === 0) {
    return;
  }
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer) || range.collapsed) {
    return;
  }
  applicationState.composerRange = range.cloneRange();
}

function restoreComposerSelection(): void {
  const editor = optionalElement<HTMLElement>("#compose-editor");
  if (!editor) {
    return;
  }
  editor.focus();
  if (!applicationState.composerRange) {
    return;
  }
  const selection = window.getSelection();
  if (!selection) {
    return;
  }
  selection.removeAllRanges();
  selection.addRange(applicationState.composerRange);
}

function wrapComposerSelection(tagName: string, attributes: Record<string, string> = {}): boolean {
  restoreComposerSelection();
  const editor = optionalElement<HTMLElement>("#compose-editor");
  const selection = window.getSelection();
  if (!editor || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) {
    return false;
  }
  const wrapper = document.createElement(tagName);
  Object.entries(attributes).forEach(([key, value]) => wrapper.setAttribute(key, value));
  wrapper.appendChild(range.extractContents());
  range.insertNode(wrapper);
  const next = document.createRange();
  next.selectNodeContents(wrapper);
  selection.removeAllRanges();
  selection.addRange(next);
  applicationState.composerRange = next.cloneRange();
  return true;
}

function linkAddress(value: string): string {
  const trimmed = value.trim();
  if (/^https:\/\/\S+$/i.test(trimmed) || /^http:\/\/\S+$/i.test(trimmed) || /^mailto:\S+$/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

function insertComposerImage(source: string, name: string): void {
  const editor = optionalElement<HTMLElement>("#compose-editor");
  if (!editor) {
    return;
  }
  const image = document.createElement("img");
  image.src = source;
  image.alt = name;
  const block = document.createElement("div");
  block.appendChild(image);
  const range = applicationState.composerRange;
  let node: Node | null = range ? range.startContainer : null;
  if (node && node.nodeType !== Node.ELEMENT_NODE) {
    node = node.parentElement;
  }
  const elementNode = node instanceof Element ? node : null;
  const link = elementNode && editor.contains(elementNode) ? elementNode.closest("a") : null;
  let blockParent: Element | null = link || elementNode;
  while (blockParent && blockParent.parentElement && blockParent.parentElement !== editor) {
    blockParent = blockParent.parentElement;
  }
  if (blockParent && blockParent.parentElement === editor) {
    editor.insertBefore(block, blockParent.nextSibling);
    return;
  }
  editor.appendChild(block);
}

function renderComposerAttachments(): void {
  const list = optionalElement<HTMLElement>("#compose-attachments");
  if (!list) {
    return;
  }
  list.innerHTML = applicationState.composeAttachments
    .map((attachment, index) => `<li>${escapeHtml(attachment.fileName)} <button class="quiet-button" type="button" data-remove-attachment="${index}">Remove</button></li>`)
    .join("");
  list.querySelectorAll<HTMLButtonElement>("[data-remove-attachment]").forEach((button) => {
    button.addEventListener("click", () => {
      applicationState.composeAttachments.splice(Number(button.dataset.removeAttachment), 1);
      renderComposerAttachments();
    });
  });
}

function readFileRecord(file: File, inline: boolean): Promise<ComposerAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.onload = () => {
      const result = String(reader.result || "");
      const encoded = result.includes(",") ? result.split(",")[1] : "";
      const identifier = inline ? `image-${Date.now()}-${applicationState.composeAttachments.length}@local` : "";
      const record: ComposerAttachment = {
        fileName: file.name,
        contentType: file.type || "application/octet-stream",
        contentEncoded: encoded,
        contentIdentifier: identifier
      };
      if (inline) {
        insertComposerImage(result, file.name);
      }
      resolve(record);
    };
    reader.readAsDataURL(file);
  });
}

async function addComposerFiles(files: FileList | null, inline: boolean): Promise<void> {
  for (const file of files || []) {
    const record = await readFileRecord(file, inline);
    if (!inline) {
      applicationState.composeAttachments.push(record);
    } else {
      record.preview = true;
    }
  }
  const input = optionalElement<HTMLInputElement>(inline ? "#compose-image" : "#compose-files");
  if (input) {
    input.value = "";
  }
  renderComposerAttachments();
}

function prepareComposerHtml(html: string): { html: string; attachments: ComposerAttachment[] } {
  const attachments: ComposerAttachment[] = [];
  let index = 0;
  const prepared = String(html || "").replace(/<img\b[^>]*\bsrc=(["'])(data:[^"']+)\1[^>]*>/gi, (tag, quote, source) => {
    const identifier = `image-${index}-${Date.now()}@local`;
    const contentType = source.slice(5, source.indexOf(";")) || "image/png";
    const extension = contentType.includes("jpeg") ? "jpg" : contentType.includes("gif") ? "gif" : contentType.includes("webp") ? "webp" : "png";
    attachments.push({
      fileName: `image-${index + 1}.${extension}`,
      contentType,
      contentEncoded: source.split(",")[1] || "",
      contentIdentifier: identifier
    });
    index += 1;
    return tag.replace(`${quote}${source}${quote}`, `${quote}cid:${identifier}${quote}`);
  });
  return { html: prepared, attachments };
}



function runFormatCommand(command: string, value?: string): void {
  restoreComposerSelection();
  document.execCommand(command, false, value);
}

function markFormatButtons(): void {
  const commands = [
    ["bold", "format-bold"],
    ["italic", "format-italic"],
    ["underline", "format-underline"]
  ] as const;
  for (const [command, identifier] of commands) {
    const button = optionalElement<HTMLButtonElement>(`#${identifier}`);
    if (!button) {
      return;
    }
    let active = false;
    try {
      active = document.queryCommandState(command);
    } catch {
      active = false;
    }
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function composeFailureMessage(error: unknown): string {
  const message = errorMessage(error);
  if (message === "Something went wrong" || message === "Request failed") {
    return "The message could not be sent. Check the addresses and try again.";
  }
  return message;
}

function sendFailureKeepsComposerOpen(error: unknown): boolean {
  const message = errorMessage(error);
  return message !== "Failed to fetch" && message !== "Load failed" && message !== "NetworkError when attempting to fetch resource.";
}

let composeRequestActive = false;

function showSendProgress(active: boolean): void {
  const button = optionalElement<HTMLButtonElement>("#send-button");
  const label = button?.querySelector("span");
  if (!button || !label) {
    return;
  }
  button.disabled = active;
  button.classList.toggle("is-sending", active);
  button.setAttribute("aria-busy", active ? "true" : "false");
  label.textContent = active ? "Sending" : "Send";
}

async function submitCompose(): Promise<void> {
  if (composeRequestActive) {
    return;
  }
  const summary = element<HTMLElement>("#compose-summary");
  const form = element<HTMLFormElement>("#compose-panel");
  clearFormErrors(form, summary);
  const editor = element<HTMLElement>("#compose-editor");
  const toAddresses = committedRecipients("#to-field");
  const copyAddresses = toAddresses ? committedRecipients("#copy-field") : null;
  const blindAddresses = copyAddresses ? committedRecipients("#blind-field") : null;
  if (!toAddresses || !copyAddresses || !blindAddresses) {
    return;
  }
  const prepared = prepareComposerHtml(editor.innerHTML);
  const payload = {
    to: toAddresses.join(", "),
    copy: copyAddresses.join(", "),
    blindCopy: blindAddresses.join(", "),
    subject: element<HTMLInputElement>("#compose-subject").value,
    text: editor.innerText,
    html: prepared.html,
    attachments: [...applicationState.composeAttachments, ...prepared.attachments],
    inReplyTo: editor.dataset.replyTo || ""
  };
  if (!toAddresses.length) {
    showComposeProblem("Enter at least one recipient.", "compose-to");
    return;
  }
  composeRequestActive = true;
  showSendProgress(true);
  try {
    await requestJson(ApiEndpoint.Messages, { method: "POST", body: JSON.stringify(payload) });
  } catch (error) {
    if (sendFailureKeepsComposerOpen(error)) {
      showSendProgress(false);
      showComposeProblem(composeFailureMessage(error));
      return;
    }
  } finally {
    composeRequestActive = false;
  }
  applicationState.folderName = MailFolderName.Sent;
  // WS3-01 round-2 fix: moving to Sent is a folder change, so the open-message
  // selection is cleared exactly like the folder-rail path does. Without this,
  // renderMailbox would try to reopen a message from the previous folder.
  applicationState.messageIdentifier = "";
  // WS3-01 fix: folder state is storage names ("sent"); renderMailbox resolves
  // any leftover display-cased value (e.g. "Sent" from the route) against the
  // folders list, so the post-send read can no longer miss the folder.
  closeComposer();
  await mailboxActions.render();
}

function closeComposer(): void {
  applicationState.compose = null;
  applicationState.composeAttachments = [];
  applicationState.composerRange = null;
  document.querySelector("#compose-window")?.remove();
}

export function openComposer(draft?: Partial<ComposeDraft>): void {
  applicationState.composeAttachments = [];
  applicationState.composerRange = null;
  applicationState.compose = {
    to: draft?.to || "",
    copy: draft?.copy || "",
    blindCopy: draft?.blindCopy || "",
    subject: draft?.subject || "",
    html: draft?.html || "",
    replyText: draft?.replyText || "",
    replyTo: draft?.replyTo || ""
  };
  document.querySelector("#compose-window")?.remove();
  renderComposer();
}

export function renderComposer(): void {
  const draft = applicationState.compose;
  if (!draft) {
    return;
  }
  const account = applicationState.bootstrap?.account;
  const fromName = account?.displayName?.trim() || "";
  const fromAddress = account?.address || "";
  const fromLabel = fromName ? `${fromName} <${fromAddress}>` : fromAddress;
  
  const host = document.createElement("div");
  host.id = "compose-window";
  host.className = "compose-window";
  host.innerHTML = composeFormHtml(draft, fromLabel);
  
  document.body.appendChild(host);
  
  const editor = element<HTMLElement>("#compose-editor");
  if (draft.html) {
    editor.innerHTML = draft.html;
  } else if (draft.replyText) {
    editor.innerText = draft.replyText;
  }
  editor.dataset.replyTo = draft.replyTo || "";
  
  setupComposeWindowControls();
  setupComposeFormatButtons();
  setupComposeAttachments();
  
  renderComposerAttachments();
  bindRecipientField("#to-field", draft.to);
  bindRecipientField("#copy-field", draft.copy);
  bindRecipientField("#blind-field", draft.blindCopy);
  
  if (draft.to) {
    editor.focus();
  } else {
    element<HTMLInputElement>("#compose-to").focus();
  }
}

function setupComposeWindowControls(): void {
  const windowElement = element<HTMLElement>("#compose-window");
  const keepSelection = (target: string) => {
    element(target).addEventListener("mousedown", keepComposerSelection);
  };
  ["#format-bold", "#format-italic", "#format-underline", "#format-link", "#format-list", "#format-numbered", "#format-left", "#format-center", "#format-right", "#insert-image"].forEach(keepSelection);
  
  const editor = element<HTMLElement>("#compose-editor");
  editor.addEventListener("mouseup", rememberComposerSelection);
  editor.addEventListener("keyup", rememberComposerSelection);
  
  element("#compose-panel").addEventListener("submit", (event) => {
    event.preventDefault();
    void submitCompose();
  });
  element("#compose-minimize").addEventListener("click", () => {
    windowElement.classList.toggle("minimized");
    windowElement.classList.remove("expanded");
  });
  element("#compose-expand").addEventListener("click", () => {
    windowElement.classList.toggle("expanded");
    windowElement.classList.remove("minimized");
  });
  element(".compose-titlebar").addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }
    if (windowElement.classList.contains("minimized")) {
      windowElement.classList.remove("minimized");
    }
  });
  element("#close-compose").addEventListener("click", () => closeComposer());
  windowElement.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeComposer();
    }
  });
  element("#show-copy").addEventListener("click", () => {
    element<HTMLElement>("#copy-row").hidden = false;
    element<HTMLElement>("#show-copy").hidden = true;
    element<HTMLInputElement>("#compose-copy").focus();
  });
  element("#show-blind-copy").addEventListener("click", () => {
    element<HTMLElement>("#blind-row").hidden = false;
    element<HTMLElement>("#show-blind-copy").hidden = true;
    element<HTMLInputElement>("#compose-blind-copy").focus();
  });
}

function setupComposeFormatButtons(): void {
  element("#format-bold").addEventListener("click", () => runFormatCommand("bold"));
  element("#format-italic").addEventListener("click", () => runFormatCommand("italic"));
  element("#format-underline").addEventListener("click", () => runFormatCommand("underline"));
  element("#format-list").addEventListener("click", () => runFormatCommand("insertUnorderedList"));
  element("#format-numbered").addEventListener("click", () => runFormatCommand("insertOrderedList"));
  element("#format-left").addEventListener("click", () => runFormatCommand("justifyLeft"));
  element("#format-center").addEventListener("click", () => runFormatCommand("justifyCenter"));
  element("#format-right").addEventListener("click", () => runFormatCommand("justifyRight"));
  element<HTMLInputElement>("#format-color").addEventListener("input", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      element<HTMLElement>("#format-color-mark").style.setProperty("--format-underline", target.value);
      runFormatCommand("foreColor", target.value);
    }
  });
  element("#format-link").addEventListener("click", () => {
    const row = element<HTMLElement>("#compose-link-row");
    row.hidden = !row.hidden;
    if (!row.hidden) {
      element<HTMLInputElement>("#compose-link").focus();
    }
  });
  element("#apply-link").addEventListener("click", () => {
    const address = linkAddress(element<HTMLInputElement>("#compose-link").value);
    const summary = element<HTMLElement>("#compose-summary");
    const form = element<HTMLFormElement>("#compose-panel");
    if (!address) {
      showComposeProblem("Use a full http, https, or mailto address.", "compose-link");
      return;
    }
    clearFormErrors(form, summary);
    if (!wrapComposerSelection("a", { href: address })) {
      showComposeProblem("Select the words that should become the link.", "compose-link");
      return;
    }
    element<HTMLElement>("#compose-link-row").hidden = true;
    element<HTMLInputElement>("#compose-link").value = "";
  });
}

function setupComposeAttachments(): void {
  element("#attach-file").addEventListener("click", () => element<HTMLInputElement>("#compose-files").click());
  element("#insert-image").addEventListener("click", () => element<HTMLInputElement>("#compose-image").click());
  element<HTMLInputElement>("#compose-files").addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      void addComposerFiles(target.files, false);
    }
  });
  element<HTMLInputElement>("#compose-image").addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      void addComposerFiles(target.files, true);
    }
  });
  element("#send-button").addEventListener("click", () => {
    void submitCompose();
  });
}
