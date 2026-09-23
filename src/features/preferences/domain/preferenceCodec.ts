/** Preserve the existing permissive JSON contract; individual preferences validate only where they already did. */
export function decodePreference<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function decodeKanbanStayPreferences(raw: string | null): Record<string, boolean> {
  const value = decodePreference<unknown>(raw, {});
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([root, preference]) => root && typeof preference === "boolean"),
  );
}

export function encodePreference<T>(value: T): string {
  return JSON.stringify(value);
}
