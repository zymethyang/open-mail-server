import type { MessageRecord } from "../../message/interfaces/mailTypes.js";

export function selectedMessages(messages: MessageRecord[], setText: string, useUniqueIdentifier: boolean): Array<{ message: MessageRecord; sequence: number }> {
  const highestUnique = messages.reduce((highest, message) => Math.max(highest, message.uniqueIdentifier), 0);
  const highestSequence = messages.length;
  const selected: Array<{ message: MessageRecord; sequence: number }> = [];
  const seenIdentifiers = new Set<string>();
  for (const part of String(setText || "").split(",")) {
    if (!part) {
      continue;
    }
    const [startText, endText] = part.includes(":") ? part.split(":") : [part, part];
    const resolveNumber = (token: string) => {
      if (token === "*") {
        return useUniqueIdentifier ? highestUnique : highestSequence;
      }
      const number = Number(token);
      return Number.isFinite(number) ? number : 0;
    };
    const start = resolveNumber(startText);
    const end = resolveNumber(endText || startText);
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    messages.forEach((message, index) => {
      const number = useUniqueIdentifier ? message.uniqueIdentifier : index + 1;
      if (number >= low && number <= high && !seenIdentifiers.has(message.identifier)) {
        seenIdentifiers.add(message.identifier);
        selected.push({ message, sequence: index + 1 });
      }
    });
  }
  return selected;
}