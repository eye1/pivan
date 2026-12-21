import type { NeedsYouTarget } from "../services/needsYouNotifications";
import type { WorkspaceSummary } from "../types";

export function needsYouDestination(
  target: NeedsYouTarget,
  workspace: WorkspaceSummary | null,
  sessionLive: boolean,
) {
  if (!workspace || workspace.root !== target.workspace) return null;
  if (sessionLive) return { kind: "session" as const, id: target.sessionId };
  if (!target.task) return null;
  for (const epic of workspace.epics) {
    const task = epic.tasks.find(
      (candidate) => candidate.path === `${workspace.root}/${target.task}`,
    );
    if (task) return { kind: "task" as const, task };
  }
  return null;
}
