import { escapeHtml } from "../../utils/escapeHtml.js";
import { buttonIcon } from "../../utils/buttonIcon.js";
import type { ComposeDraft } from "../../interfaces/models.js";

function composeIcon(path: string): string {
  return `<svg class="compose-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function composeHeaderHtml(): string {
  return `
      <header class="compose-titlebar">
        <h2>New message</h2>
        <div class="compose-window-controls">
          <button id="compose-minimize" class="compose-control" type="button" aria-label="Minimize">${composeIcon(`<path d="M5 12h14"/>`)}</button>
          <button id="compose-expand" class="compose-control" type="button" aria-label="Expand">${composeIcon(`<path d="M8 4H4v4"/><path d="M4 4l6 6"/><path d="M16 20h4v-4"/><path d="M20 20l-6-6"/>`)}</button>
          <button id="close-compose" class="compose-control" type="button" aria-label="Close">${composeIcon(`<path d="M6 6l12 12"/><path d="M18 6L6 18"/>`)}</button>
        </div>
      </header>`;
}

function composeRecipientFieldsHtml(draft: ComposeDraft): string {
  const copyHidden = draft.copy ? "" : " hidden";
  const blindHidden = draft.blindCopy ? "" : " hidden";
  
  return `
      <div class="compose-row recipient-row">
        <label for="compose-to">To</label>
        <div class="recipient-line">
          <div id="to-field" class="recipient-field">
            <input id="compose-to" autocomplete="off" aria-label="To">
          </div>
          <div class="compose-extra">
            <button id="show-copy" class="compose-extra-button" type="button"${draft.copy ? " hidden" : ""}>Cc</button>
            <button id="show-blind-copy" class="compose-extra-button" type="button"${draft.blindCopy ? " hidden" : ""}>Bcc</button>
          </div>
        </div>
      </div>
      <div id="copy-row" class="compose-row recipient-row"${copyHidden}>
        <label for="compose-copy">Cc</label>
        <div id="copy-field" class="recipient-field">
          <input id="compose-copy" autocomplete="off" aria-label="Cc">
        </div>
      </div>
      <div id="blind-row" class="compose-row recipient-row"${blindHidden}>
        <label for="compose-blind-copy">Bcc</label>
        <div id="blind-field" class="recipient-field">
          <input id="compose-blind-copy" autocomplete="off" aria-label="Bcc">
        </div>
      </div>`;
}

function composeToolbarHtml(): string {
  return `
        <div id="compose-format" class="compose-format" role="toolbar" aria-label="Formatting">
          <button id="format-bold" class="format-button" type="button" aria-label="Bold" aria-pressed="false"><strong>B</strong></button>
          <button id="format-italic" class="format-button" type="button" aria-label="Italic" aria-pressed="false">${composeIcon(`<path d="M10 5h7"/><path d="M8 19h7"/><path d="M15 5L10 19"/>`)}</button>
          <button id="format-underline" class="format-button" type="button" aria-label="Underline" aria-pressed="false"><span class="format-underline">U</span></button>
          <label class="format-color"><span class="visually-hidden">Text color</span><span id="format-color-mark" class="format-color-mark">A</span><input id="format-color" type="color" value="#1a1a1a"></label>
          <button id="format-list" class="format-button" type="button" aria-label="Bulleted list">${composeIcon(`<path d="M9 7h11"/><path d="M9 12h11"/><path d="M9 17h11"/><circle cx="4.5" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17" r="1" fill="currentColor" stroke="none"/>`)}</button>
          <button id="format-numbered" class="format-button" type="button" aria-label="Numbered list">${composeIcon(`<path d="M10 7h10"/><path d="M10 12h10"/><path d="M10 17h10"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M4 14h2l-2 3h2"/>`)}</button>
          <button id="format-left" class="format-button" type="button" aria-label="Align left">${composeIcon(`<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h16"/>`)}</button>
          <button id="format-center" class="format-button" type="button" aria-label="Align center">${composeIcon(`<path d="M4 6h16"/><path d="M7 12h10"/><path d="M4 18h16"/>`)}</button>
          <button id="format-right" class="format-button" type="button" aria-label="Align right">${composeIcon(`<path d="M4 6h16"/><path d="M10 12h10"/><path d="M4 18h16"/>`)}</button>
        </div>
        <button id="attach-file" class="format-button" type="button" aria-label="Attach files">${composeIcon(`<path d="M21.4 11.6l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.5-8.5a3.5 3.5 0 0 1 5 5l-8.6 8.5a2 2 0 0 1-2.8-2.8l7.8-7.8"/>`)}</button>
        <button id="format-link" class="format-button" type="button" aria-label="Insert link">${composeIcon(`<path d="M10 13a5 5 0 0 0 7.1.1l2.1-2.1a5 5 0 0 0-7.1-7.1l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.1-.1L4.8 13a5 5 0 0 0 7.1 7.1l1.2-1.2"/>`)}</button>
        <button id="insert-image" class="format-button" type="button" aria-label="Insert image">${composeIcon(`<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M20 16l-5-5-8 8"/>`)}</button>`;
}

export function composeFormHtml(draft: ComposeDraft, fromLabel: string): string {
  return `
    <form id="compose-panel" class="compose-form">
      ${composeHeaderHtml()}
      <div id="compose-summary" class="error-summary" tabindex="-1" hidden></div>
      <div class="compose-row"><span class="compose-label">From</span><span class="compose-from">${escapeHtml(fromLabel)}</span></div>
      ${composeRecipientFieldsHtml(draft)}
      <div class="compose-row"><label for="compose-subject">Subject</label><input id="compose-subject" value="${escapeHtml(draft.subject)}"></div>
      <div id="compose-editor" class="editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message"></div>
      <input id="compose-files" type="file" multiple hidden>
      <input id="compose-image" type="file" accept="image/*" hidden>
      <ul id="compose-attachments" class="attachment-list"></ul>
      <div id="compose-link-row" class="link-row" hidden>
        <label class="visually-hidden" for="compose-link">Link address</label>
        <input id="compose-link" placeholder="https://example.com">
        <button id="apply-link" class="compose-extra-button" type="button">Apply</button>
      </div>
      <div class="compose-actions">
        <button id="send-button" class="send-button" type="button">${buttonIcon("send")}<span>Send</span></button>
        ${composeToolbarHtml()}
      </div>
    </form>`;
}