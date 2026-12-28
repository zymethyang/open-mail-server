import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import {
  bindMessageFrame,
  messageFrameHeightProperty,
  messagePreviewStylesheetPath,
  previewDocument
} from "../../src/web/client/utils/presentation.js";

const stylesDirectory = path.join(process.cwd(), "src/web/styles");
const mailboxStylesPath = path.join(stylesDirectory, "mailbox.css");
const messagePreviewStylesPath = path.join(stylesDirectory, "messagePreview.css");
const presentationClientPath = path.join(process.cwd(), "src/web/client/utils/presentation.ts");
const messagePaneClientPath = path.join(process.cwd(), "src/web/client/components/mailbox/messagePane.ts");

interface FrameStubOptions {
  scrollHeights: number[];
  readyState?: string | null;
  imageCount?: number;
}

function createFrameStub(options: FrameStubOptions) {
  const loadHandlers: (() => void)[] = [];
  const imageLoadHandlers: (() => void)[] = [];
  const propertyWrites: [string, string][] = [];
  let scrollHeightReads = 0;
  const contentDocument =
    options.readyState === null
      ? null
      : {
          readyState: options.readyState ?? "loading",
          documentElement: {
            get scrollHeight() {
              const heights = options.scrollHeights;
              const value = heights[Math.min(scrollHeightReads, heights.length - 1)];
              scrollHeightReads += 1;
              return value;
            }
          },
          querySelectorAll(selector: string) {
            if (selector !== "img") {
              return [];
            }
            return Array.from({ length: options.imageCount ?? 0 }, () => ({
              addEventListener(type: string, handler: () => void) {
                if (type === "load") {
                  imageLoadHandlers.push(handler);
                }
              }
            }));
          }
        };
  const frame = {
    addEventListener(type: string, handler: () => void) {
      if (type === "load") {
        loadHandlers.push(handler);
      }
    },
    contentDocument,
    style: {
      setProperty(name: string, value: string) {
        propertyWrites.push([name, value]);
      }
    }
  };
  return {
    frame: frame as unknown as HTMLIFrameElement,
    loadHandlers,
    imageLoadHandlers,
    propertyWrites
  };
}

describe("message preview presentation", () => {
  it("links the external preview stylesheet instead of an inline style element", () => {
    const document = previewDocument("<p>Hello <b>world</b></p>");
    assert.equal(document.startsWith("<!DOCTYPE html>"), true);
    assert.equal(document.includes("<style"), false);
    assert.equal(
      document.includes(`<link rel="stylesheet" href="${messagePreviewStylesheetPath}">`),
      true
    );
    assert.equal(document.includes('<meta charset="utf-8">'), true);
    assert.equal(document.includes("<body><p>Hello <b>world</b></p></body>"), true);
  });

  it("serves the preview stylesheet from the self-hosted styles directory", () => {
    assert.equal(messagePreviewStylesheetPath, "/styles/messagePreview.css");
  });

  it("keeps the preview rules in the message preview stylesheet", async () => {
    const styles = await readFile(messagePreviewStylesPath, "utf8");
    assert.equal(/html,\s*body\s*\{\s*margin:\s*0;\s*\}/.test(styles), true);
    assert.equal(/img\s*\{\s*max-width:\s*100%;\s*height:\s*auto;\s*\}/.test(styles), true);
  });

  it("drives the message frame height through the stylesheet custom property", async () => {
    const [mailboxStyles, presentationSource] = await Promise.all([
      readFile(mailboxStylesPath, "utf8"),
      readFile(presentationClientPath, "utf8")
    ]);
    assert.equal(
      mailboxStyles.includes(`height: var(${messageFrameHeightProperty}, 100%)`),
      true
    );
    assert.equal(presentationSource.includes("setProperty(messageFrameHeightProperty"), true);
    assert.equal(presentationSource.includes(".style.height ="), false);
  });

  it("fits the frame height through the custom property when the frame loads", () => {
    const stub = createFrameStub({ scrollHeights: [321] });
    bindMessageFrame(stub.frame);
    assert.equal(stub.propertyWrites.length, 0);
    for (const handler of stub.loadHandlers) {
      handler();
    }
    assert.deepEqual(stub.propertyWrites, [
      [messageFrameHeightProperty, "0px"],
      [messageFrameHeightProperty, "321px"]
    ]);
  });

  it("corrects the frame height when the content grows while resizing", () => {
    const stub = createFrameStub({ scrollHeights: [100, 321, 321] });
    bindMessageFrame(stub.frame);
    for (const handler of stub.loadHandlers) {
      handler();
    }
    assert.deepEqual(stub.propertyWrites, [
      [messageFrameHeightProperty, "0px"],
      [messageFrameHeightProperty, "100px"],
      [messageFrameHeightProperty, "321px"]
    ]);
  });

  it("refits the frame when message images finish loading", () => {
    const stub = createFrameStub({ scrollHeights: [100], imageCount: 1 });
    bindMessageFrame(stub.frame);
    for (const handler of stub.loadHandlers) {
      handler();
    }
    const writesAfterLoad = stub.propertyWrites.length;
    assert.equal(stub.imageLoadHandlers.length, 1);
    for (const handler of stub.imageLoadHandlers) {
      handler();
    }
    assert.deepEqual(stub.propertyWrites.slice(writesAfterLoad), [
      [messageFrameHeightProperty, "0px"],
      [messageFrameHeightProperty, "100px"]
    ]);
  });

  it("resizes immediately when the frame document is already complete", () => {
    const stub = createFrameStub({ scrollHeights: [240], readyState: "complete" });
    bindMessageFrame(stub.frame);
    assert.deepEqual(stub.propertyWrites, [
      [messageFrameHeightProperty, "0px"],
      [messageFrameHeightProperty, "240px"]
    ]);
  });

  it("leaves the frame height untouched when the frame document is unavailable", () => {
    const stub = createFrameStub({ scrollHeights: [321], readyState: null });
    bindMessageFrame(stub.frame);
    assert.equal(stub.propertyWrites.length, 0);
  });

  it("keeps the reading pane message frame sandboxed without scripts", async () => {
    const messagePaneSource = await readFile(messagePaneClientPath, "utf8");
    assert.equal(messagePaneSource.includes('sandbox="allow-same-origin"'), true);
    assert.equal(messagePaneSource.includes("allow-scripts"), false);
  });
});