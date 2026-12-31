import { isEpicAssistantRole, type PiSessionDisplayType } from "../../../shared/piSessionIdentity";

interface EpicAssistantTab {
  cockpitSessionId: number | null;
  displayRole?: PiSessionDisplayType;
  groupId?: string | null;
}

function epicFolderForSession(input: {
  liveCockpitSessionId: number | null;
  taskPath: string | null;
  tabs: readonly EpicAssistantTab[];
  epics: readonly { id: string; path: string }[];
}): string | null {
  const { liveCockpitSessionId, taskPath, tabs, epics } = input;
  if (liveCockpitSessionId === null || taskPath) return null;
  const tab = tabs.find((candidate) => candidate.cockpitSessionId === liveCockpitSessionId);
  if (!tab?.groupId || !isEpicAssistantRole(tab.displayRole)) return null;
  const epic = epics.find((candidate) => candidate.id === tab.groupId);
  return epic ? epic.path.replace(/\/$/, "") : null;
}

export function decisionLogPathForSession(input: Parameters<typeof epicFolderForSession>[0]) {
  const folder = epicFolderForSession(input);
  return folder ? `${folder}/decisions.md` : null;
}
