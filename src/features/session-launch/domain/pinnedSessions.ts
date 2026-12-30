import { isEpicAssistantRole, type PiSessionDisplayType } from "../../../shared/piSessionIdentity";
import { resumePathForTab } from "./resumeAvailability";
import type { PiSessionTabView } from "./shellModel";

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

function pinnableSession(
  role: PiSessionDisplayType,
  path: string | null | undefined,
  label: string,
  epicId?: string | null,
): PinnedSession | null {
  const assistant = isEpicAssistantRole(role);
  if ((!assistant && role !== "other") || !path?.trim()) return null;
  return {
    path,
    label: label.slice(0, LABEL_LIMIT),
    kind: assistant ? "epic" : "ordinary",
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

function groupPinnedSessions(entries: readonly PinnedSession[]) {
  const groups = new Map<string, PinnedSession[]>();
  const other: PinnedSession[] = [];
  for (const pin of entries) {
    if (!pin.epicId) {
      other.push(pin);
      continue;
    }
    const group = groups.get(pin.epicId);
    if (group) group.push(pin);
    else groups.set(pin.epicId, [pin]);
  }
  const ordered = [...groups]
    .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))
    .map(([epicId, pins]) => ({ epicId, pins }));
  return other.length > 0 ? [...ordered, { epicId: undefined, pins: other }] : ordered;
}

function refreshPinnedSession(pin: PinnedSession, openPin: PinnedSession | undefined) {
  if (!openPin) return pin;
  const epicId = openPin.epicId ?? pin.epicId;
  if (openPin.label === pin.label && epicId === pin.epicId) return pin;
  return { ...pin, label: openPin.label, ...(epicId ? { epicId } : {}) };
}

export type PinFileLookup = "checking" | "ready" | "missing" | "error";

export type PinnedResumeState = "open" | "closed";

export function pinnedResumePresentation(
  openStatus: string | undefined,
  pending: boolean,
  lookup: PinFileLookup,
): { state: PinnedResumeState | null; status: string | null; disabled: boolean } {
  if (openStatus !== undefined) {
    return {
      state: "open",
      status: openStatus === "error" ? "Session error" : null,
      disabled: false,
    };
  }
  const disabled = pending || lookup === "checking" || lookup === "missing";
  if (pending) return { state: null, status: "Resuming…", disabled };
  if (lookup === "ready") return { state: "closed", status: null, disabled: false };
  const texts = {
    checking: "Checking…",
    missing: "Session file unavailable",
    error: "Session lookup failed",
  };
  return { state: null, status: texts[lookup], disabled };
}

function pinForTab(tab: PiSessionTabView, path: string | undefined) {
  return pinnableSession(tab.displayRole ?? "other", path, tab.label, tab.groupId);
}

type SessionPaths = Readonly<Record<string, string | null>>;

export function projectOpenSessionPins(
  tabs: readonly PiSessionTabView[],
  paths: SessionPaths,
  workspaceRoot: string | null,
  read: PinnedSessionsRead,
) {
  const pinnedPaths = new Set(read.state === "ready" ? read.entries.map((pin) => pin.path) : []);
  return tabs.map((tab) => {
    const path = resumePathForTab(tab, paths[tab.sessionId]);
    return {
      tab,
      pin: workspaceRoot && read.state === "ready" ? pinForTab(tab, path) : null,
      isPinned: pinnedPaths.has(path ?? ""),
    };
  });
}

export function projectPinnedSessionGroups(
  entries: readonly PinnedSession[],
  tabs: readonly PiSessionTabView[],
  paths: SessionPaths,
) {
  const openByPath = new Map(tabs.map((tab) => [resumePathForTab(tab, paths[tab.sessionId]), tab]));
  return groupPinnedSessions(entries).map(({ epicId, pins }) => ({
    epicId,
    rows: pins.map((pin) => ({ pin, openTab: openByPath.get(pin.path) })),
  }));
}

export function refreshOpenSessionPins(
  entries: readonly PinnedSession[],
  tabs: readonly PiSessionTabView[],
  paths: SessionPaths,
) {
  const openPins = new Map<string, PinnedSession>();
  for (const tab of tabs) {
    const pin = pinForTab(tab, resumePathForTab(tab, paths[tab.sessionId]));
    if (pin) openPins.set(pin.path, pin);
  }
  const refreshed = entries.map((pin) => refreshPinnedSession(pin, openPins.get(pin.path)));
  return refreshed.some((pin, index) => pin !== entries[index]) ? refreshed : entries;
}

export function togglePinnedSession(entries: readonly PinnedSession[], pin: PinnedSession) {
  if (entries.some((entry) => entry.path === pin.path)) {
    return entries.filter((entry) => entry.path !== pin.path);
  }
  return entries.length < PINNED_SESSIONS_LIMIT ? [...entries, pin] : null;
}
