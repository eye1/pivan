import {
  isPiSessionDisplayType,
  type PiSessionLaunchIdentity,
  type PiSessionDisplayType,
} from "../../../shared/piSessionIdentity";
import type { PiSessionHistory } from "../../../shared/piActivity";
export type { PiSessionLaunchIdentity } from "../../../shared/piSessionIdentity";

export interface PiSessionTabInfo {
  sessionId: string;
  cockpitSessionId: number | null;
  label: string;
  resumeSessionPath?: string;
  launchIdentity?: PiSessionLaunchIdentity;
  savedGrouping?: {
    workspaceRoot: string;
    path: string;
    epicId: string | null;
    displayType?: PiSessionDisplayType;
  };
}

interface DisplayedPiSessionTab extends PiSessionTabInfo {
  groupId?: string | null;
  displayRole?: PiSessionDisplayType;
}

export interface PiSessionTabView extends DisplayedPiSessionTab {
  status: string;
  isActive: boolean;
  taskProgressPercent?: number | null;
}

interface PiSessionTaskProgressFacts {
  byTaskPath: ReadonlyMap<string, number | null>;
  creationSessionIds: ReadonlySet<string>;
  sessionsById: Readonly<Record<number, { taskPath: string | null }>>;
  contextByCockpitId: Readonly<Record<number, { taskPath?: string | null }>>;
}

function taskProgressForTab(
  tab: PiSessionTabInfo,
  facts?: PiSessionTaskProgressFacts,
): number | null {
  if (!facts || tab.cockpitSessionId === null || facts.creationSessionIds.has(tab.sessionId)) {
    return null;
  }
  const taskPath =
    facts.sessionsById[tab.cockpitSessionId]?.taskPath ??
    facts.contextByCockpitId[tab.cockpitSessionId]?.taskPath;
  const progress = taskPath ? facts.byTaskPath.get(taskPath) : null;
  return typeof progress === "number" && Number.isFinite(progress)
    ? Math.min(100, Math.max(0, progress))
    : null;
}

export interface RegisteredPiSessionTab {
  sessionId: string;
  cockpitSessionId: number;
  label?: string | null;
  launchIdentity?: PiSessionLaunchIdentity;
  context?: { taskPath?: string | null } | null;
}

function labelForRegisteredPiSession(
  sessionId: string,
  cockpitSessionId: number,
  registeredLabel?: string | null,
): string {
  const label = registeredLabel?.trim();
  if (label) return label;
  if (sessionId.startsWith("kanban-task-")) return "Kanban task";
  return `Pi ${cockpitSessionId}`;
}

export function shouldAutoFocusRegisteredPiSession(
  sessionId: string,
  context?: { taskPath?: string | null } | null,
): boolean {
  if (sessionId.startsWith("guided-create-task-")) return true;
  return sessionId.startsWith("kanban-task-") && Boolean(context?.taskPath);
}

export function mergePiSessionTabs(
  registeredTabs: RegisteredPiSessionTab[],
  localTabs: PiSessionTabInfo[],
): PiSessionTabInfo[] {
  const next: PiSessionTabInfo[] = registeredTabs.map((registered) => ({
    sessionId: registered.sessionId,
    cockpitSessionId: registered.cockpitSessionId,
    label: labelForRegisteredPiSession(
      registered.sessionId,
      registered.cockpitSessionId,
      registered.label,
    ),
    ...(registered.launchIdentity ? { launchIdentity: registered.launchIdentity } : {}),
  }));
  for (const localTab of localTabs) {
    const existingIndex = next.findIndex((tab) => tab.sessionId === localTab.sessionId);
    if (existingIndex >= 0) {
      next[existingIndex] = {
        ...next[existingIndex],
        ...localTab,
        cockpitSessionId: next[existingIndex].cockpitSessionId,
        label: next[existingIndex].label,
      };
      continue;
    }
    next.push(localTab);
  }
  return next;
}

function reconcilePiSessionOrder(order: string[], currentIds: string[]): string[] {
  const remaining = new Set(currentIds);
  const next = order.filter((id) => remaining.delete(id));
  for (const id of currentIds) {
    if (remaining.delete(id)) next.push(id);
  }
  return next.length === order.length && next.every((id, index) => id === order[index])
    ? order
    : next;
}

interface SessionSemanticIdentity extends PiSessionLaunchIdentity {
  epicId: string | null;
  taskNumber: number | null;
}

interface PiSessionPlacement {
  sessionId: string;
  cockpitSessionId: number | null;
  launchIdentity: PiSessionLaunchIdentity;
  identity: SessionSemanticIdentity;
}

export interface PiSessionPlacementState {
  rows: PiSessionPlacement[];
  removalHold: boolean;
  pending: boolean;
  release: number;
}

export interface PiSessionIdentityFacts {
  workspaceRoot?: string | null;
  rpcSessionPaths?: Readonly<Record<string, string | null>>;
  tasks: ReadonlyMap<string, { epicId: string; taskId: string }>;
  epicIds: ReadonlySet<string>;
  sessionsById: Readonly<Record<number, { taskPath: string | null }>>;
  contextByCockpitId: Readonly<
    Record<number, { taskPath?: string | null; epicId?: string | null }>
  >;
}

export function epicAssistantLaunchIdentity(label: string): PiSessionLaunchIdentity | undefined {
  const match = label.match(/^Epic assistant(?: · (E\d{4}) · | (E\d{4}) )(?!·)\S.*$/);
  return match ? { role: "epic", epicId: match[1] ?? match[2] } : undefined;
}

export function validatedResumeGrouping(
  grouping: PiSessionHistory["savedEpicGrouping"],
  workspace: { root: string; epics: readonly { id: string }[] } | null,
): PiSessionHistory["savedEpicGrouping"] {
  if (!grouping || !workspace || grouping.workspaceRoot !== workspace.root) return undefined;
  const { epicId } = grouping;
  return epicId === null ||
    (/^E\d{4}$/.test(epicId) && workspace.epics.some((epic) => epic.id === epicId))
    ? grouping
    : undefined;
}

function initialSessionIdentity(tab: PiSessionTabInfo): PiSessionLaunchIdentity {
  if (tab.launchIdentity) return tab.launchIdentity;
  if (tab.resumeSessionPath) return { role: "other" };
  if (tab.sessionId.startsWith("guided-create-task-")) {
    return { role: "creator", epicId: tab.label.match(/^Create task · [^·]+ · (E\d{4})$/)?.[1] };
  }
  const epic = epicAssistantLaunchIdentity(tab.label);
  if (epic) return epic;
  return { role: tab.sessionId.startsWith("kanban-task-") ? "task" : "other" };
}

function semanticIdentity(
  tab: PiSessionTabInfo,
  launch: PiSessionLaunchIdentity,
  facts: PiSessionIdentityFacts,
): SessionSemanticIdentity {
  const context =
    tab.cockpitSessionId === null ? null : facts.contextByCockpitId[tab.cockpitSessionId];
  const taskPath =
    (tab.cockpitSessionId === null ? null : facts.sessionsById[tab.cockpitSessionId]?.taskPath) ??
    context?.taskPath;
  const task = taskPath ? facts.tasks.get(taskPath) : null;
  const saved = tab.savedGrouping;
  const currentPath = facts.rpcSessionPaths?.[tab.sessionId];
  const validSaved =
    saved &&
    saved.workspaceRoot === facts.workspaceRoot &&
    (!currentPath || currentPath === saved.path) &&
    (saved.epicId === null || facts.epicIds.has(saved.epicId));
  const fallbackEpic = saved ? (validSaved ? saved.epicId : undefined) : launch.epicId;
  const savedType =
    validSaved && tab.resumeSessionPath === saved.path && isPiSessionDisplayType(saved.displayType)
      ? saved.displayType
      : undefined;
  const role = savedType && !tab.launchIdentity ? savedType : launch.role;
  const epicId = taskPath ? task?.epicId : (context?.epicId ?? fallbackEpic);
  const taskMatch = task?.taskId.match(/^T(\d{4})$/);
  return {
    role:
      role === "other" && !savedType && task && !tab.launchIdentity && !tab.resumeSessionPath
        ? "task"
        : role,
    epicId: epicId && /^E\d{4}$/.test(epicId) && facts.epicIds.has(epicId) ? epicId : null,
    taskNumber: taskMatch && Number(taskMatch[1]) > 0 ? Number(taskMatch[1]) : null,
  };
}

function sameIdentity(a: SessionSemanticIdentity, b: SessionSemanticIdentity) {
  return a.epicId === b.epicId && a.role === b.role && a.taskNumber === b.taskNumber;
}

const roleRank = { epic: 0, creator: 1, task: 2, other: 3 };

export function reconcilePiSessionPlacement(
  previous: PiSessionPlacementState,
  tabs: PiSessionTabInfo[],
  facts: PiSessionIdentityFacts,
  held: boolean,
  release: number,
): PiSessionPlacementState {
  const byId = new Map(tabs.map((tab) => [tab.sessionId, tab]));
  const removed = previous.rows.some((row) => !byId.has(row.sessionId));
  const order = reconcilePiSessionOrder(
    previous.rows.map((row) => row.sessionId),
    [...byId.keys()],
  );
  const priorById = new Map(previous.rows.map((row) => [row.sessionId, row]));
  let semanticChange = false;
  const desired = order.map((sessionId) => {
    const tab = byId.get(sessionId)!;
    const prior = priorById.get(sessionId);
    const sameSession =
      prior && (prior.cockpitSessionId === null || prior.cockpitSessionId === tab.cockpitSessionId);
    const launchIdentity =
      tab.launchIdentity ?? (sameSession ? prior.launchIdentity : initialSessionIdentity(tab));
    const identity = semanticIdentity(tab, launchIdentity, facts);
    if (!sameSession || !sameIdentity(prior.identity, identity)) semanticChange = true;
    return { sessionId, cockpitSessionId: tab.cockpitSessionId, launchIdentity, identity };
  });
  const removalHold =
    (previous.removalHold && previous.release === release) ||
    (removed && (previous.pending || semanticChange));
  let rows = desired;
  if (held || removalHold) {
    rows = desired.map((row) => {
      const prior = priorById.get(row.sessionId);
      return { ...row, identity: prior?.identity ?? { ...row.identity, epicId: null } };
    });
  } else if (semanticChange || previous.pending) {
    rows.sort(
      (a, b) =>
        (a.identity.epicId ? Number(a.identity.epicId.slice(1)) : Infinity) -
          (b.identity.epicId ? Number(b.identity.epicId.slice(1)) : Infinity) ||
        roleRank[a.identity.role] - roleRank[b.identity.role] ||
        (a.identity.taskNumber ?? Infinity) - (b.identity.taskNumber ?? Infinity),
    );
  }
  const pending = (held || removalHold) && (semanticChange || previous.pending);
  if (
    previous.pending === pending &&
    previous.removalHold === removalHold &&
    previous.release === release &&
    previous.rows.length === rows.length &&
    rows.every((row, i) => {
      const old = previous.rows[i];
      return (
        old.sessionId === row.sessionId &&
        old.cockpitSessionId === row.cockpitSessionId &&
        old.launchIdentity === row.launchIdentity &&
        sameIdentity(old.identity, row.identity)
      );
    })
  )
    return previous;
  return { rows, removalHold, pending, release };
}

export function findLiveRegisteredPiTab(
  registeredTabs: RegisteredPiSessionTab[],
  liveCockpitSessionId: number | null,
): RegisteredPiSessionTab | null {
  return registeredTabs.find((tab) => tab.cockpitSessionId === liveCockpitSessionId) ?? null;
}

export function buildPiSessionTabViews(
  displayedTabs: DisplayedPiSessionTab[],
  effectiveActivePiSessionId: string | null,
  statuses: Record<string, string>,
  taskProgress?: PiSessionTaskProgressFacts,
): PiSessionTabView[] {
  return displayedTabs.map((tab) => ({
    ...tab,
    status: statuses[tab.sessionId] ?? "disconnected",
    isActive: effectiveActivePiSessionId === tab.sessionId,
    taskProgressPercent: taskProgressForTab(tab, taskProgress),
  }));
}

export function planPiSessionClose(
  sessionId: string,
  localTabs: PiSessionTabInfo[],
  displayedTabs: PiSessionTabInfo[],
  effectiveActivePiSessionId: string | null,
) {
  const closingIndex = displayedTabs.findIndex((tab) => tab.sessionId === sessionId);
  const closingTab = closingIndex === -1 ? null : displayedTabs[closingIndex];
  const remainingLocalTabs = localTabs.filter((tab) => tab.sessionId !== sessionId);
  const wasActive = effectiveActivePiSessionId === sessionId;
  const nextActiveTab =
    wasActive && closingIndex !== -1
      ? (displayedTabs[closingIndex + 1] ?? displayedTabs[closingIndex - 1] ?? null)
      : null;

  return { closingTab, remainingLocalTabs, wasActive, nextActiveTab };
}

export function piSessionStatusClass(status: string): string {
  if (status === "running" || status === "connecting") return "pi-session-tab-status-busy";
  if (status === "connected" || status === "idle") return "pi-session-tab-status-idle";
  return "pi-session-tab-status-unknown";
}
