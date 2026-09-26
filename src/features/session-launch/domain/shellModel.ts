export interface PiSessionTabInfo {
  sessionId: string;
  cockpitSessionId: number | null;
  label: string;
}

export interface PiSessionTabView extends PiSessionTabInfo {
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
  // Match Cockpit's current-association precedence, independently for every row.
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
  return (
    sessionId.startsWith("kanban-task-") &&
    !sessionId.includes("-resume-") &&
    Boolean(context?.taskPath)
  );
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
  }));
  for (const localTab of localTabs) {
    const existingIndex = next.findIndex((tab) => tab.sessionId === localTab.sessionId);
    if (existingIndex >= 0) {
      next[existingIndex] = {
        ...localTab,
        cockpitSessionId: next[existingIndex].cockpitSessionId,
        // Registered labels project confirmed Pi facts, including background renames.
        label: next[existingIndex].label,
      };
      continue;
    }
    next.push(localTab);
  }
  return next;
}

export function findLiveRegisteredPiTab(
  registeredTabs: RegisteredPiSessionTab[],
  liveCockpitSessionId: number | null,
): RegisteredPiSessionTab | null {
  return registeredTabs.find((tab) => tab.cockpitSessionId === liveCockpitSessionId) ?? null;
}

export function buildPiSessionTabViews(
  displayedTabs: PiSessionTabInfo[],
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
  const closingTab = displayedTabs.find((tab) => tab.sessionId === sessionId) ?? null;
  const remainingLocalTabs = localTabs.filter((tab) => tab.sessionId !== sessionId);
  const remainingDisplayedTabs = displayedTabs.filter((tab) => tab.sessionId !== sessionId);
  const wasActive = effectiveActivePiSessionId === sessionId;
  const nextActiveTab = wasActive
    ? (remainingDisplayedTabs[remainingDisplayedTabs.length - 1] ?? null)
    : null;

  return { closingTab, remainingLocalTabs, wasActive, nextActiveTab };
}

export function piSessionStatusClass(status: string): string {
  if (status === "running" || status === "connecting") return "pi-session-tab-status-busy";
  if (status === "connected" || status === "idle") return "pi-session-tab-status-idle";
  return "pi-session-tab-status-unknown";
}
