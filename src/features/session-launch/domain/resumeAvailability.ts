import type { PiSessionTabInfo } from "./shellModel";

export function resumePathForTab(
  tab: Pick<PiSessionTabInfo, "resumeSessionPath">,
  activeSessionPath: string | null | undefined,
): string | undefined {
  return activeSessionPath || tab.resumeSessionPath;
}

export function openResumeSessionPaths(
  tabs: readonly Pick<PiSessionTabInfo, "sessionId" | "resumeSessionPath">[],
  sessions: Readonly<Record<string, { activeSessionPath?: string | null; ended?: boolean }>>,
): ReadonlySet<string> {
  const paths = new Set<string>();
  for (const tab of tabs) {
    if (sessions[tab.sessionId]?.ended) continue;
    const path = resumePathForTab(tab, sessions[tab.sessionId]?.activeSessionPath);
    if (path) paths.add(path);
  }
  return paths;
}

export function endedTabsContinuedElsewhere(
  tabs: readonly Pick<PiSessionTabInfo, "sessionId" | "resumeSessionPath">[],
  sessions: Parameters<typeof openResumeSessionPaths>[1],
): string[] {
  const open = openResumeSessionPaths(tabs, sessions);
  return tabs
    .filter((tab) => {
      const session = sessions[tab.sessionId];
      const path = resumePathForTab(tab, session?.activeSessionPath);
      return session?.ended && path !== undefined && open.has(path);
    })
    .map((tab) => tab.sessionId);
}
