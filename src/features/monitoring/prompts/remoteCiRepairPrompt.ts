import type { KanbanRemoteCiRequest, KanbanRemoteCiRunHistory } from "../../../shared/kanban";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";

export type RemoteCiRepairPromptInput = {
  workspaceRoot: string;
  task: { id: string; slug: string; path: string; statusText: string | null };
  request: KanbanRemoteCiRequest;
  run?: KanbanRemoteCiRunHistory | null;
};

import {
  diagnosticField,
  repairDiagnosticSection,
} from "../../../lib/repairDiagnosticPresentation";

function line(label: string, value: string | number | null | undefined, budget = 256) {
  return diagnosticField(label, value, budget, { absent: "unknown" });
}

function evidence(input: RemoteCiRepairPromptInput) {
  const { workspaceRoot, task, request, run } = input;
  return repairDiagnosticSection([
    line("Workspace", workspaceRoot, 768),
    line("Task ID", task.id),
    line("Task slug", task.slug),
    line("Task path", task.path, 768),
    line("Task status", task.statusText),
    line("Request ID", request.requestId),
    line("Request kind", request.kind),
    line("Repository owner", request.repository.owner),
    line("Repository name", request.repository.name),
    line("Workflow", request.workflow.name ?? request.workflow.path ?? request.workflow.id),
    line(
      "Required checks",
      request.requiredChecks.length
        ? `${request.requiredChecks.length} total, showing ${Math.min(8, request.requiredChecks.length)}, omitted ${Math.max(0, request.requiredChecks.length - 8)}`
        : "workflow-level",
    ),
    ...request.requiredChecks
      .slice(0, 8)
      .map((check, index) => line(`Required check ${index + 1}`, check)),
    line("Target ref", request.targetRef, 512),
    line("Required SHA", request.requiredSha),
    line("Request state", request.state),
    line("PR", request.pullRequest?.url, 768),
    line("Latest observation run", request.lastObservation?.runUrl, 768),
    line("Latest observation head", request.lastObservation?.headSha),
    line("Latest observation conclusion", request.lastObservation?.conclusion),
    line("Latest observation error", request.lastObservation?.error, 2_400),
    line("History run", run?.runUrl, 768),
    line("History conclusion", run?.conclusion),
  ]);
}

export async function buildRemoteCiRepairPrompt(input: RemoteCiRepairPromptInput) {
  const template = await readWorkspacePromptTemplate("remote-ci-repair");
  return renderWorkspacePromptTemplate(template, ["REMOTE_CI_EVIDENCE"], ["REMOTE_CI_EVIDENCE"], {
    REMOTE_CI_EVIDENCE: evidence(input),
  });
}
