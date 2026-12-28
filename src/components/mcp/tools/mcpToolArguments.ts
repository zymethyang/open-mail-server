import { HttpError } from "../../httpError/index.js";
import { maximumMcpListLimit, defaultMcpListLimit } from "../constants/mcpServerConstants.js";

export function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `${key} is required and must be a non-empty string`);
  }
  return value.trim();
}

export function optionalString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new HttpError(400, `${key} must be a string`);
  }
  return value;
}

export function optionalBoolean(source: Record<string, unknown>, key: string): boolean | undefined {
  const value = source[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new HttpError(400, `${key} must be a boolean`);
  }
  return value;
}

export function requireStringArray(source: Record<string, unknown>, key: string, maximumItems: number): string[] {
  const value = source[key];
  if (!Array.isArray(value) || value.length === 0) {
    throw new HttpError(400, `${key} is required and must be a non-empty array`);
  }
  if (value.length > maximumItems) {
    throw new HttpError(400, `${key} accepts at most ${maximumItems} items`);
  }
  const items = value.map((item, index) => {
    if (typeof item !== "string" || !item.trim()) {
      throw new HttpError(400, `${key}[${index}] must be a non-empty string`);
    }
    return item.trim();
  });
  return items;
}

export function optionalLimit(source: Record<string, unknown>, fallback = defaultMcpListLimit): number {
  const value = source.limit;
  if (value === undefined || value === null) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximumMcpListLimit) {
    throw new HttpError(400, `limit must be a whole number between 1 and ${maximumMcpListLimit}`);
  }
  return parsed;
}

