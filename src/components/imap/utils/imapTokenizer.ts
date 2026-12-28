export type ImapToken = string | ImapToken[];

export function tokenizeImap(input: string): ImapToken[] {
  const tokens: ImapToken[] = [];
  let index = 0;

  function skipSpace(): void {
    while (input[index] === " ") {
      index += 1;
    }
  }

  function readQuoted(): string {
    index += 1;
    let value = "";
    while (index < input.length) {
      if (input[index] === "\\") {
        value += input[index + 1] || "";
        index += 2;
        continue;
      }
      if (input[index] === '"') {
        index += 1;
        return value;
      }
      value += input[index];
      index += 1;
    }
    return value;
  }

  function readAtom(): string {
    const start = index;
    while (index < input.length) {
      const character = input[index];
      if (character === " " || character === ")" || character === "(") {
        break;
      }
      if (character === "[") {
        index += 1;
        let depth = 1;
        while (index < input.length && depth > 0) {
          if (input[index] === "[") {
            depth += 1;
          } else if (input[index] === "]") {
            depth -= 1;
          }
          index += 1;
        }
        continue;
      }
      index += 1;
    }
    return input.slice(start, index);
  }

  function readToken(): ImapToken {
    if (input[index] === '"') {
      return readQuoted();
    }
    if (input[index] === "(") {
      index += 1;
      const list: ImapToken[] = [];
      while (index < input.length && input[index] !== ")") {
        skipSpace();
        if (index >= input.length || input[index] === ")") {
          break;
        }
        const position = index;
        list.push(readToken());
        if (index === position) {
          index += 1;
        }
        skipSpace();
      }
      if (input[index] === ")") {
        index += 1;
      }
      return list;
    }
    if (input[index] === ")") {
      index += 1;
      return ")";
    }
    return readAtom();
  }

  while (index < input.length) {
    skipSpace();
    if (index >= input.length) {
      break;
    }
    const position = index;
    tokens.push(readToken());
    if (index === position) {
      index += 1;
    }
  }
  return tokens;
}

const dateMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function parseImapDateTime(value: string): string | null {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const monthIndex = dateMonths.indexOf(match[2].toLowerCase());
  const day = Number(match[1]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (monthIndex < 0 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const zone = match[7];
  const zoneSign = zone.startsWith("-") ? -1 : 1;
  const zoneMinutes = zoneSign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5)));
  const utcMillis = Date.UTC(year, monthIndex, day, hour, minute, second) - zoneMinutes * 60 * 1000;
  const date = new Date(utcMillis);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

export function appendDetails(tokens: ImapToken[]): { flagNames: string[]; receivedAt: string } {
  const flagNames: string[] = [];
  let receivedAt = "";
  for (const token of tokens.slice(3)) {
    if (Array.isArray(token)) {
      flagNames.push(...token.map((item) => String(item)));
      continue;
    }
    const received = parseImapDateTime(String(token));
    if (received) {
      receivedAt = received;
    }
  }
  return { flagNames, receivedAt };
}