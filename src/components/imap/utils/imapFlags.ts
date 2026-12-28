import type { MessageRecord } from "../../message/interfaces/mailTypes.js";
import { FlagStoreMode } from "../enums/flagStoreMode.js";

type FlagField = "seen" | "answered" | "flagged" | "deleted" | "draft";

const flagFields: Array<[string, FlagField]> = [
  ["\\Seen", "seen"],
  ["\\Answered", "answered"],
  ["\\Flagged", "flagged"],
  ["\\Deleted", "deleted"],
  ["\\Draft", "draft"]
];

export function flagList(message: Pick<MessageRecord, FlagField | "keywords">): string {
  const names = [
    ...flagFields.filter(([, field]) => message[field]).map(([name]) => name),
    ...(message.keywords || [])
  ];
  return `FLAGS (${names.join(" ")})`;
}

export function parseStoreMode(word: string): { mode: FlagStoreMode; silent: boolean } | null {
  const upper = word.toUpperCase();
  const silent = upper.endsWith(".SILENT");
  const base = silent ? upper.slice(0, -".SILENT".length) : upper;
  if (base === "+FLAGS") {
    return { mode: FlagStoreMode.Add, silent };
  }
  if (base === "-FLAGS") {
    return { mode: FlagStoreMode.Remove, silent };
  }
  if (base === "FLAGS") {
    return { mode: FlagStoreMode.Replace, silent };
  }
  return null;
}

export function applyFlags(
  message: Pick<MessageRecord, FlagField | "keywords">,
  mode: FlagStoreMode,
  flagNames: string[]
): Pick<MessageRecord, FlagField | "keywords"> {
  const next: Record<FlagField, boolean> = {
    seen: Boolean(message.seen),
    answered: Boolean(message.answered),
    flagged: Boolean(message.flagged),
    deleted: Boolean(message.deleted),
    draft: Boolean(message.draft)
  };
  let keywords = mode === FlagStoreMode.Replace ? [] : [...(message.keywords || [])];
  if (mode === FlagStoreMode.Replace) {
    for (const field of Object.keys(next) as FlagField[]) {
      next[field] = false;
    }
  }
  for (const name of flagNames.map((item) => String(item).trim()).filter(Boolean)) {
    const field = flagFields.find(([flag]) => flag.toLowerCase() === name.toLowerCase())?.[1];
    if (field) {
      next[field] = mode !== FlagStoreMode.Remove;
      continue;
    }
    if (name.startsWith("\\") || /[\s()"]/.test(name)) {
      continue;
    }
    const exists = keywords.some((keyword) => keyword.toLowerCase() === name.toLowerCase());
    if (mode === FlagStoreMode.Remove) {
      keywords = keywords.filter((keyword) => keyword.toLowerCase() !== name.toLowerCase());
    } else if (!exists) {
      keywords.push(name);
    }
  }
  return { ...next, keywords };
}