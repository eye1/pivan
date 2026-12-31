import { type PiSessionTabInfo, type PiSessionLaunchIdentity } from "./shellModel";
import { isEpicAssistantRole, isPiSessionDisplayType } from "../../../shared/piSessionIdentity";

export const REMEMBERED_SESSIONS_VERSION = 1;
const REMEMBERED_SESSIONS_LIMIT = 64;
const LABEL_LIMIT = 200;

type RememberedSessionKind = "ordinary" | "epic" | "creator" | "task";
type RememberedSessionStatus = "running" | "idle";

export interface RememberedSession {
  sessionId: string;
  path: string;
  kind: RememberedSessionKind;
  label: string;
  status: RememberedSessionStatus;
  taskPath?: string;
  runId?: string;
}

export interface RememberedSessionsRecord {
  version: typeof REMEMBERED_SESSIONS_VERSION;
  workspaceRoot: string;
  backendId: string;
  entries: RememberedSession[];
}

export type RememberedSessionsRead =
  | { state: "empty" }
  | { state: "unsupported"; reason: string }
  | { state: "ready"; record: RememberedSessionsRecord; dropped: number };

export interface SessionRestoreTabFact {
  sessionId: string;
  label: string;
  path: string | null;
  role: PiSessionLaunchIdentity["role"];
  status: string;
  ended: boolean;
  taskPath: string | null;
  runId: string | null;
}

export function sessionRestoreRole(
  tab: Pick<PiSessionTabInfo, "sessionId" | "launchIdentity" | "savedGrouping">,
): PiSessionLaunchIdentity["role"] {
  const saved = tab.savedGrouping?.displayType;
  if (tab.launchIdentity) return tab.launchIdentity.role;
  if (isPiSessionDisplayType(saved)) return saved;
  return tab.sessionId.startsWith("guided-create-task-") ? "creator" : "other";
}

function kindFor(fact: SessionRestoreTabFact): RememberedSessionKind {
  if (fact.role === "creator") return fact.role;
  if (isEpicAssistantRole(fact.role)) return "epic";
  return "ordinary";
}

function statusFor(
  fact: SessionRestoreTabFact,
  previous: RememberedSession | undefined,
): RememberedSessionStatus {
  if (fact.status === "running") return "running";
  if (fact.status === "connecting" || fact.status === "disconnected") {
    return previous?.status ?? "idle";
  }
  return "idle";
}

export interface RememberedSessionsReconciliation {
  entries: RememberedSession[];
  observed: ReadonlySet<string>;
}

export function reconcileRememberedSessions(input: {
  facts: readonly SessionRestoreTabFact[];
  stored: readonly RememberedSession[];
  observed: ReadonlySet<string>;
}): RememberedSessionsReconciliation {
  const storedByPath = new Map(input.stored.map((entry) => [entry.path, entry]));
  const storedBySession = new Map(input.stored.map((entry) => [entry.sessionId, entry]));
  const current = new Map<string, RememberedSession>();
  const notEndedPaths = new Set(input.facts.filter((f) => !f.ended).map((f) => f.path));
  for (const fact of input.facts) {
    const before = fact.path ? storedByPath.get(fact.path) : storedBySession.get(fact.sessionId);
    const path = fact.path ?? before?.path;
    if (!path || current.has(path) || (fact.ended && notEndedPaths.has(path))) continue;
    const { taskPath, runId } = fact.taskPath && fact.runId ? fact : (before ?? fact);
    current.set(path, {
      sessionId: fact.sessionId,
      path,
      kind: taskPath && runId ? "task" : kindFor(fact),
      label: fact.label.slice(0, LABEL_LIMIT),
      status: statusFor(fact, before),
      ...(taskPath && runId ? { taskPath, runId } : {}),
    });
  }
  const observed = new Set([...input.observed, ...current.keys()]);
  const entries: RememberedSession[] = [];
  for (const entry of input.stored) {
    const live = current.get(entry.path);
    if (live) entries.push(live);
    else if (!input.observed.has(entry.path)) entries.push(entry);
  }
  const known = new Set(entries.map((entry) => entry.path));
  for (const [path, entry] of current) if (!known.has(path)) entries.push(entry);
  return { entries: entries.slice(0, REMEMBERED_SESSIONS_LIMIT), observed };
}

function parseEntry(value: unknown): RememberedSession | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  const { sessionId, path, kind, label, status, taskPath, runId } = entry;
  if (typeof sessionId !== "string" || typeof path !== "string" || !path.trim()) return null;
  if (typeof label !== "string") return null;
  if (kind !== "ordinary" && kind !== "epic" && kind !== "creator" && kind !== "task") return null;
  if (status !== "running" && status !== "idle") return null;
  if (kind === "task") {
    if (typeof taskPath !== "string" || !taskPath || typeof runId !== "string" || !runId) {
      return null;
    }
    return { sessionId, path, kind, label, status, taskPath, runId };
  }
  return { sessionId, path, kind, label, status };
}

export function parseRememberedSessions(
  raw: string | null,
  workspaceRoot: string,
): RememberedSessionsRead {
  if (raw === null) return { state: "empty" };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { state: "unsupported", reason: "the remembered-session record is unreadable" };
  }
  if (typeof value !== "object" || value === null) {
    return { state: "unsupported", reason: "the remembered-session record is unreadable" };
  }
  const record = value as Record<string, unknown>;
  if (record.version !== REMEMBERED_SESSIONS_VERSION) {
    return {
      state: "unsupported",
      reason: "the remembered-session record was written by an incompatible version",
    };
  }
  if (record.workspaceRoot !== workspaceRoot || !Array.isArray(record.entries)) {
    return { state: "empty" };
  }
  const entries = record.entries
    .slice(0, REMEMBERED_SESSIONS_LIMIT)
    .map(parseEntry)
    .filter((entry): entry is RememberedSession => entry !== null);
  return {
    state: "ready",
    dropped: record.entries.length - entries.length,
    record: {
      version: REMEMBERED_SESSIONS_VERSION,
      workspaceRoot,
      backendId: typeof record.backendId === "string" ? record.backendId : "",
      entries,
    },
  };
}

export function isColdStart(record: RememberedSessionsRecord, backendId: string): boolean {
  return record.backendId !== backendId;
}

type RestoreSkipReason = "already-open" | "duplicate";

export type RestoreStep =
  | { action: "resume"; entry: RememberedSession; sendContinue: boolean }
  | { action: "resume-task"; entry: RememberedSession; sendContinue: boolean }
  | { action: "skip"; entry: RememberedSession; reason: RestoreSkipReason };

export function planSessionRestore(input: {
  enabled: boolean;
  entries: readonly RememberedSession[];
  openPaths: ReadonlySet<string>;
}): RestoreStep[] {
  if (!input.enabled) return [];
  const seen = new Set<string>();
  return input.entries.map((entry): RestoreStep => {
    if (seen.has(entry.path)) return { action: "skip", entry, reason: "duplicate" };
    seen.add(entry.path);
    if (input.openPaths.has(entry.path)) return { action: "skip", entry, reason: "already-open" };
    const sendContinue = entry.status === "running";
    return entry.kind === "task"
      ? { action: "resume-task", entry, sendContinue }
      : { action: "resume", entry, sendContinue };
  });
}
