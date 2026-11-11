import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";

const stageGuideRoute =
  "Read/reuse rh-task/kanban-stages.md relative to the advertised skill for saved-stage selection and review/readiness versus delivery; current controls remain independent.";

export const DEFAULT_KANBAN_START_NEXT_ACTION =
  "Start one Pi session to complete the task from canonical task files.";
export const DEFAULT_KANBAN_START_RESUME_PROMPT =
  "Read checklist.md, plan.md, trace.md, and kanban.json, then complete the task end-to-end.";
export const DEFAULT_KANBAN_START_EVIDENCE = "Created by one-click Kanban task start.";

export function buildKanbanPreflightResumePrompt({
  taskId,
  runId,
}: {
  taskId: string;
  runId: string;
}) {
  return `Resume ${taskId} by opening the linked Pi session for task run ${runId}. ${stageGuideRoute}`;
}

export async function buildWorkspaceKanbanPreflightResumePrompt(input: {
  taskId: string;
  runId: string;
}) {
  const template = await readWorkspacePromptTemplate("kanban-preflight-resume");
  return renderWorkspacePromptTemplate(template, ["taskId", "runId"], ["taskId", "runId"], input);
}

export function buildKanbanRunningResumePrompt({
  taskId,
  cockpitSessionId,
  rpcSessionId,
  runId,
}: {
  taskId: string;
  cockpitSessionId: number;
  rpcSessionId: string;
  runId: string;
}) {
  return `Resume ${taskId} by opening cockpit session ${cockpitSessionId} / Pi RPC session ${rpcSessionId} for one-click task run ${runId}. ${stageGuideRoute}`;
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

export function buildKanbanCleanSessionResumePrompt({
  taskId,
  rpcSessionId,
  sessionPath,
  autoPromptSent = true,
}: {
  taskId: string;
  rpcSessionId: string;
  sessionPath: string;
  autoPromptSent?: boolean;
}) {
  if (!autoPromptSent) {
    return `Resume ${taskId} by opening clean GUI Pi session ${rpcSessionId}; preserved history appears to be awaiting operator input, so the resume button does not auto-send \`Continue from where you left off.\` after switching to ${sessionPath}. ${stageGuideRoute}`;
  }
  return `Resume ${taskId} by opening clean GUI Pi session ${rpcSessionId}; the resume button sends exactly \`Continue from where you left off.\` after switching to ${sessionPath}. ${stageGuideRoute}`;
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
          ? "preserved history appears to be awaiting operator input, so the resume button does not auto-send `Continue from where you left off.`"
          : "the resume button sends exactly `Continue from where you left off.`",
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
  return `Resume ${taskId} run ${runId} by opening a clean Pi session, issuing /resume for the preserved Pi session file, then reading checklist.md, plan.md, trace.md, and kanban.json. ${stageGuideRoute}`;
}

export async function buildWorkspaceKanbanInterruptedResumePrompt(input: {
  taskId: string;
  runId: string;
}) {
  const template = await readWorkspacePromptTemplate("kanban-interrupted-resume");
  return renderWorkspacePromptTemplate(template, ["taskId", "runId"], ["taskId", "runId"], input);
}
