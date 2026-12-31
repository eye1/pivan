interface RecordedTask {
  statusText?: string | null;
  kanban?: {
    scheduler?: { piSessionPath?: string | null; runState?: string | null } | null;
  } | null;
}

export function endedSessionNotice(
  summary: { epics: Array<{ tasks: RecordedTask[] }> } | null,
  conversationPath: string | null,
  continuesElsewhere = false,
): string {
  if (continuesElsewhere) return "Session ended. It continues in another tab.";
  const resumesTask =
    conversationPath &&
    summary?.epics.some((epic) =>
      epic.tasks.some(
        (task) =>
          task.kanban?.scheduler?.piSessionPath === conversationPath &&
          task.kanban.scheduler.runState !== "cancelled" &&
          !/✅ Done|❌ Cancelled/.test(task.statusText ?? ""),
      ),
    );
  return `Session ended. Use ${resumesTask ? "Resume task" : "Resume existing session"}.`;
}
