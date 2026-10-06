import type { KanbanRemoteCiRequest, KanbanRemoteCiRunHistory } from "../../../shared/kanban";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";

export type RemoteCiRepairPromptInput = {
  workspaceRoot: string;
  task: { id: string; slug: string; path: string; statusText: string | null };
  request: KanbanRemoteCiRequest;
  run?: KanbanRemoteCiRunHistory | null;
};

function line(label: string, value: unknown) {
  return `- ${label}: ${value ?? "unknown"}`;
}

function evidence(input: RemoteCiRepairPromptInput) {
  const { workspaceRoot, task, request, run } = input;
  return [
    line("Workspace", workspaceRoot),
    line("Task", `${task.id} — ${task.slug}`),
    line("Task path", task.path),
    line("Task status", task.statusText),
    line("Request ID", request.requestId),
    line("Request kind", request.kind),
    line("Repository", `${request.repository.owner}/${request.repository.name}`),
    line("Workflow", request.workflow.name ?? request.workflow.path ?? request.workflow.id),
    line("Required checks", request.requiredChecks.join(", ") || "workflow-level"),
    line("Target ref", request.targetRef),
    line("Required SHA", request.requiredSha),
    line("Request state", request.state),
    line("PR", request.pullRequest?.url),
    line("Latest observation run", request.lastObservation?.runUrl),
    line("Latest observation head", request.lastObservation?.headSha),
    line("Latest observation conclusion", request.lastObservation?.conclusion),
    line("Latest observation error", request.lastObservation?.error),
    run ? line("History run", run.runUrl) : null,
    run ? line("History conclusion", run.conclusion) : null,
  ]
    .filter((item): item is string => Boolean(item))
    .join("\n");
}

export async function buildRemoteCiRepairPrompt(input: RemoteCiRepairPromptInput) {
  const template = await readWorkspacePromptTemplate("remote-ci-repair");
  return renderWorkspacePromptTemplate(template, ["REMOTE_CI_EVIDENCE"], ["REMOTE_CI_EVIDENCE"], {
    REMOTE_CI_EVIDENCE: evidence(input),
  });
}
