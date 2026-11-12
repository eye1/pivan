// Kanban handoff text stored in kanban.json `handoffResumePrompt`. No model reads it:
// an actual Resume sends only "Continue from where you left off." to the preserved
// session. These are short factual one-liners for humans and later agents.

export const DEFAULT_KANBAN_START_NEXT_ACTION =
  "Start one Pi session to complete the task from canonical task files.";
export const DEFAULT_KANBAN_START_RESUME_PROMPT =
  "Read checklist.md, plan.md, trace.md, and kanban.json, then complete the task end-to-end.";
export const DEFAULT_KANBAN_START_EVIDENCE = "Created by one-click Kanban task start.";

const controls = "Current saved controls and rh-task apply.";

export function buildKanbanPreflightResumePrompt(input: { taskId: string; runId: string }) {
  return `Resume ${input.taskId} run ${input.runId} from its linked Pi session. ${controls}`;
}

export function buildKanbanRunningResumePrompt(input: {
  taskId: string;
  cockpitSessionId: number;
  rpcSessionId: string;
  runId: string;
}) {
  return `Resume ${input.taskId} run ${input.runId} in cockpit session ${input.cockpitSessionId} / Pi RPC session ${input.rpcSessionId}. ${controls}`;
}

export function buildKanbanCleanSessionResumePrompt(input: {
  taskId: string;
  rpcSessionId: string;
  sessionPath: string;
  autoPromptSent?: boolean;
}) {
  const sent =
    input.autoPromptSent === false
      ? "history appears to await operator input, so Resume does not auto-send `Continue from where you left off.`"
      : "Resume sends exactly `Continue from where you left off.`";
  return `Resume ${input.taskId} in clean GUI Pi session ${input.rpcSessionId} (${input.sessionPath}); ${sent}. ${controls}`;
}

export function buildKanbanInterruptedResumePrompt(input: { taskId: string; runId: string }) {
  return `Resume ${input.taskId} run ${input.runId} by reopening its preserved Pi session file, then read checklist.md, plan.md, trace.md, and kanban.json. ${controls}`;
}

// Async names kept for the run-workflow ports; no template I/O.
export const buildWorkspaceKanbanPreflightResumePrompt = async (
  input: Parameters<typeof buildKanbanPreflightResumePrompt>[0],
) => buildKanbanPreflightResumePrompt(input);
export const buildWorkspaceKanbanRunningResumePrompt = async (
  input: Parameters<typeof buildKanbanRunningResumePrompt>[0],
) => buildKanbanRunningResumePrompt(input);
export const buildWorkspaceKanbanCleanSessionResumePrompt = async (
  input: Parameters<typeof buildKanbanCleanSessionResumePrompt>[0],
) => buildKanbanCleanSessionResumePrompt(input);
export const buildWorkspaceKanbanInterruptedResumePrompt = async (
  input: Parameters<typeof buildKanbanInterruptedResumePrompt>[0],
) => buildKanbanInterruptedResumePrompt(input);
