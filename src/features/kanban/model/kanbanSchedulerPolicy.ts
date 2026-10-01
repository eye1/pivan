import type { KanbanMetadata } from "../../../shared/kanban";
import { formatKanbanLane } from "./kanbanBoard";
import { KANBAN_COMPACT_SAFETY_GATES, buildTaskSpecificKanbanPolicy } from "./kanbanAutonomy";
import type { KanbanStartHitlGates } from "../domain/startIntent";

export function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function normalizeLabel(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeKanbanStartHitlGates(
  gates: Partial<KanbanStartHitlGates> | null | undefined,
): KanbanStartHitlGates {
  return {
    qaManualSmoke: Boolean(gates?.qaManualSmoke),
    reviewPr: Boolean(gates?.reviewPr),
    deployRelease: Boolean(gates?.deployRelease),
  };
}

function hasSelectedHitlGate(gates: KanbanStartHitlGates) {
  return gates.qaManualSmoke || gates.reviewPr || gates.deployRelease;
}

export function formatHitlGateSummary(gates: KanbanStartHitlGates) {
  if (!hasSelectedHitlGate(gates)) {
    return "Selected HITL gates: none. An ordinary checked PR merge and its configured push-triggered CI/CD may proceed when safe-auto-merge and task/repo policy permit, including local-CI-sufficient routing where pending hosted checks are app-owned async hygiene; manual production operations, GitHub branch-protection refusals, and explicit prohibitions remain gated.";
  }

  const lines = ["Selected HITL gates for this run:"];
  if (gates.qaManualSmoke) {
    lines.push(
      "- QA manual smoke gate: run required validation and agent/app smoke first, then terminalize as needs-operator before Review/PR so the operator can perform additional manual smoke confirmation. Record evidence and exact next action.",
    );
  }
  if (gates.reviewPr) {
    lines.push(
      "- Review/PR gate: open or update the PR, capture bounded one-shot PR/check metadata, then terminalize as needs-operator before merge for operator review/merge approval. Do not wait/poll solely for hosted remote CI; pending hosted checks may be app-owned async hygiene when local-CI-sufficient policy applies, but known failed checks still block and this explicit gate overrides safe auto-merge for this run.",
    );
  }
  if (gates.deployRelease) {
    lines.push(
      "- Deploy/release gate: terminalize as needs-operator before a deployment-triggering merge or any deploy/release action. Record the checked PR/CI state, expected automatic workflow, and exact approval needed.",
    );
  }
  lines.push(
    "Selected gates are explicit human approval requirements; do not mark the task Done or weaken false-Done prevention while a selected gate remains unsatisfied.",
  );
  return lines.join("\n");
}

export function formatPolicyExceptions(metadata: KanbanMetadata | null | undefined) {
  const exceptions = buildTaskSpecificKanbanPolicy(metadata);
  const lines = [
    `Mode ${metadata?.modeType ?? "Dispatcher-managed"}; autonomy ${metadata?.autonomyLevel ?? "A3"}; lane ${formatKanbanLane(metadata?.currentLane)}.`,
    `Safety gates: ${KANBAN_COMPACT_SAFETY_GATES}`,
  ];
  if (exceptions.allowedActions.length > 0) {
    lines.push(`Task-specific allowed actions: ${exceptions.allowedActions.join(", ")}.`);
  }
  if (exceptions.forbiddenActions.length > 0) {
    lines.push(`Task-specific forbidden actions: ${exceptions.forbiddenActions.join(", ")}.`);
  }
  if (exceptions.stopConditions.length > 0) {
    lines.push(`Task-specific stop conditions: ${exceptions.stopConditions.join("; ")}.`);
  }
  if (
    exceptions.allowedActions.length === 0 &&
    exceptions.forbiddenActions.length === 0 &&
    exceptions.stopConditions.length === 0
  ) {
    lines.push("No task-specific policy exceptions are recorded in kanban.json.");
  }
  return lines.join("\n");
}
