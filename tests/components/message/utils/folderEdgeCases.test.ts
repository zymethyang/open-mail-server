import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findFolder, isSafeStorageName, storageNameFromDisplay, maximumFolderNameLength } from "../../../../src/components/message/utils/folder.js";
import { permanentFolders } from "../../../../src/components/message/constants/permanentFolders.js";
import type { MailFolder } from "../../../../src/components/message/interfaces/mailTypes.js";

describe("folder edge cases", () => {
  it("handles empty folder lists", () => {
    assert.equal(findFolder([], "inbox"), null);
    assert.equal(findFolder([], "anything"), null);
    assert.equal(findFolder([], null), null);
    assert.equal(findFolder([], ""), null);
  });

  it("handles very long folder names", () => {
    const veryLongName = "a".repeat(maximumFolderNameLength + 1);
    assert.equal(storageNameFromDisplay(veryLongName), "");
    const exactMaxLength = "b".repeat(maximumFolderNameLength);
    assert.notEqual(storageNameFromDisplay(exactMaxLength), "");
  });

  it("handles special characters in folder names", () => {
    assert.equal(storageNameFromDisplay("Folder/With/Slashes"), "Folder%2FWith%2FSlashes");
    assert.equal(storageNameFromDisplay("Folder\\With\\Backslashes"), "Folder%5CWith%5CBackslashes");
    assert.equal(storageNameFromDisplay("Folder&With=Ampersand"), "Folder%26With%3DAmpersand");
    assert.equal(storageNameFromDisplay("Folder With Spaces"), "Folder%20With%20Spaces");
    assert.equal(storageNameFromDisplay("Folder\"With\"Quotes"), "Folder%22With%22Quotes");
  });

  it("handles nested folder paths", () => {
    const nested = [{ storageName: "Clients%2FSmith", displayName: "Clients/Smith", label: "Clients/Smith", permanent: false, specialUse: "" }];
    assert.equal(findFolder(nested, "Clients/Smith")?.storageName, "Clients%2FSmith");
    assert.equal(findFolder(nested, "Clients%2FSmith")?.storageName, "Clients%2FSmith");
  });

  it("detects duplicate folder names", () => {
    const duplicates: MailFolder[] = [
      { storageName: "inbox", displayName: "Inbox", label: "Inbox", permanent: true, specialUse: "\\Inbox" },
      { storageName: "Inbox", displayName: "Inbox", label: "Inbox", permanent: true, specialUse: "\\Inbox" }
    ];
    const found = findFolder(duplicates, "inbox");
    assert.ok(found);
    assert.equal(found?.storageName, "inbox");
  });

  it("rejects folder names with null bytes", () => {
    assert.equal(storageNameFromDisplay("Folder\0With\0Nulls"), "");
  });

  it("rejects folder names that are just dots", () => {
    assert.equal(storageNameFromDisplay("."), "");
    assert.equal(storageNameFromDisplay(".."), "");
    assert.equal(storageNameFromDisplay("..."), "...");
  });

  it("handles isSafeStorageName edge cases", () => {
    assert.equal(isSafeStorageName("normal-folder"), true);
    assert.equal(isSafeStorageName("folder.with.dots"), true);
    assert.equal(isSafeStorageName("folder~tilde"), true);
    assert.equal(isSafeStorageName("folder!exclamation"), true);
    assert.equal(isSafeStorageName("folder%2Fencoded"), true);
    assert.equal(isSafeStorageName(""), false);
    assert.equal(isSafeStorageName("folder/with/slash"), false);
    assert.equal(isSafeStorageName("folder\\with\\backslash"), false);
    assert.equal(isSafeStorageName("folder\0with\0null"), false);
    assert.equal(isSafeStorageName("a".repeat(601)), false);
    assert.equal(isSafeStorageName("."), false);
    assert.equal(isSafeStorageName(".."), false);
  });

  it("handles case insensitive inbox matching", () => {
    const folders: MailFolder[] = [
      { storageName: "inbox", displayName: "Inbox", label: "Inbox", permanent: true, specialUse: "\\Inbox" }
    ];
    assert.equal(findFolder(folders, "INBOX")?.storageName, "inbox");
    assert.equal(findFolder(folders, "Inbox")?.storageName, "inbox");
    assert.equal(findFolder(folders, "inBoX")?.storageName, "inbox");
  });

  it("handles folder names with only whitespace", () => {
    assert.equal(storageNameFromDisplay("   "), "");
    assert.equal(storageNameFromDisplay("\t\n"), "");
    assert.equal(findFolder(permanentFolders, "   "), null);
  });

  it("finds folders by storage name when displayName does not match", () => {
    const folders: MailFolder[] = [
      { storageName: "encoded%20name", displayName: "Different Display", label: "Different Display", permanent: false, specialUse: "" }
    ];
    assert.equal(findFolder(folders, "encoded%20name")?.storageName, "encoded%20name");
  });
});