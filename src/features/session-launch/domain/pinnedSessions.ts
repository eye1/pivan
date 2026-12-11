import type { PiSessionDisplayType } from "../../../shared/piSessionIdentity";

export const PINNED_SESSIONS_VERSION = 1;
export const PINNED_SESSIONS_LIMIT = 64;
const LABEL_LIMIT = 200;

export interface PinnedSession {
  path: string;
  label: string;
  kind: "ordinary" | "epic";
  epicId?: string;
}

export type PinnedSessionsRead =
  { state: "ready"; entries: readonly PinnedSession[] } | { state: "unsupported" };

export function pinnableSession(
  role: PiSessionDisplayType,
  path: string | null | undefined,
  label: string,
  epicId?: string | null,
): PinnedSession | null {
  if ((role !== "epic" && role !== "other") || !path?.trim()) return null;
  return {
    path,
    label: label.slice(0, LABEL_LIMIT),
    kind: role === "epic" ? "epic" : "ordinary",
    ...(epicId && /^E\d{4}$/.test(epicId) ? { epicId } : {}),
  };
}

export function parsePinnedSessions(raw: string | null, workspaceRoot: string): PinnedSessionsRead {
  if (raw === null) return { state: "ready", entries: [] };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { state: "unsupported" };
  }
  if (typeof value !== "object" || !value) return { state: "unsupported" };
  const { version, workspaceRoot: root, entries } = value as Record<string, unknown>;
  if (version !== PINNED_SESSIONS_VERSION || root !== workspaceRoot || !Array.isArray(entries)) {
    return { state: "unsupported" };
  }
  const pins = new Map<string, PinnedSession>();
  for (const entry of entries as unknown[]) {
    if (typeof entry !== "object" || !entry) continue;
    const { path, label, kind, epicId } = entry as Record<string, unknown>;
    if (kind !== "epic" && kind !== "ordinary") continue;
    if (typeof path !== "string" || typeof label !== "string" || pins.has(path)) continue;
    const pin = pinnableSession(
      kind === "epic" ? "epic" : "other",
      path,
      label,
      typeof epicId === "string" ? epicId : null,
    );
    if (pin) pins.set(path, pin);
    if (pins.size === PINNED_SESSIONS_LIMIT) break;
  }
  return { state: "ready", entries: [...pins.values()] };
}

export function togglePinnedSession(entries: readonly PinnedSession[], pin: PinnedSession) {
  if (entries.some((entry) => entry.path === pin.path)) {
    return entries.filter((entry) => entry.path !== pin.path);
  }
  return entries.length < PINNED_SESSIONS_LIMIT ? [...entries, pin] : null;
}
