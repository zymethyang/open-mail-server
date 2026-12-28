import { months, weekdays } from "../constants/calendar.js";
import { normalizeAddress } from "../../text/index.js";

export function formatRfc5322Date(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${weekdays[date.getUTCDay()]}, ${day} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} ${hours}:${minutes}:${seconds} +0000`;
}

export function formatInternalDate(isoDate: string): string {
  const date = new Date(isoDate);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${day}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()} ${hours}:${minutes}:${seconds} +0000`;
}

export function cleanHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function encodeHeaderValue(value: string): string {
  const safe = cleanHeader(value);
  if (!safe || /^[\x20-\x7E]*$/.test(safe)) {
    return safe;
  }
  return `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

export function formatAddressHeader(name: string, address: string): string {
  const safeAddress = normalizeAddress(address);
  const safeName = encodeHeaderValue(name);
  if (!safeName || safeName === safeAddress) {
    return safeAddress;
  }
  if (/^[\x20-\x7E]*$/.test(safeName) && !/["\\]/.test(safeName)) {
    return `"${safeName}" <${safeAddress}>`;
  }
  return `${safeName} <${safeAddress}>`;
}