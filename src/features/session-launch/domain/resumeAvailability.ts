import type { PiSessionTabInfo } from "./shellModel";

export function openResumeSessionPaths(
  tabs: readonly Pick<PiSessionTabInfo, "sessionId" | "resumeSessionPath">[],
  sessions: Readonly<Record<string, { activeSessionPath?: string | null }>>,
): ReadonlySet<string> {
  const paths = new Set<string>();
  for (const tab of tabs) {
    const path = sessions[tab.sessionId]?.activeSessionPath || tab.resumeSessionPath;
    if (path) paths.add(path);
  }
  return paths;
}
