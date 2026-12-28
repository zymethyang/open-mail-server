export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

export function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}