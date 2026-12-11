interface EpicAssistantTab {
  cockpitSessionId: number | null;
  displayRole?: string;
  groupId?: string | null;
}

export function epicTracePathForSession(input: {
  liveCockpitSessionId: number | null;
  taskPath: string | null;
  tabs: readonly EpicAssistantTab[];
  epics: readonly { id: string; path: string }[];
}): string | null {
  const { liveCockpitSessionId, taskPath, tabs, epics } = input;
  if (liveCockpitSessionId === null || taskPath) return null;
  const tab = tabs.find((candidate) => candidate.cockpitSessionId === liveCockpitSessionId);
  if (tab?.displayRole !== "epic" || !tab.groupId) return null;
  const epic = epics.find((candidate) => candidate.id === tab.groupId);
  return epic ? `${epic.path.replace(/\/$/, "")}/trace.md` : null;
}
