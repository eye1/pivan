import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";

export const DEFAULT_KANBAN_START_NEXT_ACTION =
  "Start one Pi session to complete the task from canonical task files.";
export const DEFAULT_KANBAN_START_RESUME_PROMPT =
  "Read checklist.md, plan.md, trace.md, and kanban.json, then complete the task end-to-end.";
export const DEFAULT_KANBAN_START_EVIDENCE = "Created by one-click Kanban task start.";

export async function buildWorkspaceKanbanPreflightResumePrompt(input: {
  taskId: string;
  runId: string;
}) {
  const template = await readWorkspacePromptTemplate("kanban-preflight-resume");
  return renderWorkspacePromptTemplate(template, ["taskId", "runId"], ["taskId", "runId"], input);
}

export async function buildWorkspaceKanbanRunningResumePrompt(input: {
  taskId: string;
  cockpitSessionId: number;
  rpcSessionId: string;
  runId: string;
}) {
  const template = await readWorkspacePromptTemplate("kanban-running-resume");
  return renderWorkspacePromptTemplate(
    template,
    ["taskId", "cockpitSessionId", "rpcSessionId", "runId"],
    ["taskId", "cockpitSessionId", "rpcSessionId", "runId"],
    input,
  );
}

export async function buildWorkspaceKanbanCleanSessionResumePrompt(input: {
  taskId: string;
  rpcSessionId: string;
  sessionPath: string;
  autoPromptSent?: boolean;
}) {
  const template = await readWorkspacePromptTemplate("kanban-clean-session-resume");
  return renderWorkspacePromptTemplate(
    template,
    ["taskId", "rpcSessionId", "sessionPath", "resumeInstruction"],
    ["taskId", "rpcSessionId", "sessionPath", "resumeInstruction"],
    {
      taskId: input.taskId,
      rpcSessionId: input.rpcSessionId,
      sessionPath: input.sessionPath,
      resumeInstruction:
        input.autoPromptSent === false
          ? "preserved history appears to be awaiting operator input, so the resume button does not auto-send `resume work`"
          : "the resume button sends exactly `resume work`",
    },
  );
}

export function buildKanbanInterruptedResumePrompt({
  taskId,
  runId,
}: {
  taskId: string;
  runId: string;
}) {
  return `Resume ${taskId} run ${runId} by opening a clean Pi session, issuing /resume for the preserved Pi session file, then reading checklist.md, plan.md, trace.md, and kanban.json.`;
}

export async function buildWorkspaceKanbanInterruptedResumePrompt(input: {
  taskId: string;
  runId: string;
}) {
  const template = await readWorkspacePromptTemplate("kanban-interrupted-resume");
  return renderWorkspacePromptTemplate(template, ["taskId", "runId"], ["taskId", "runId"], input);
}
