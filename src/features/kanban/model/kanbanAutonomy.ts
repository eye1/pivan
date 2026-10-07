import type { KanbanGuardrail, KanbanMetadata } from "../../../shared/kanban";
import type { KanbanLaneId } from "./kanbanBoard";
import { getKanbanGuardrailStatus } from "./kanbanBoard";
import type { KanbanBranchPrSnapshot } from "./kanbanBranchPr";

type KanbanAutonomyControlState = "placeholder" | "gated" | "needs-operator";

export type KanbanPolicyExceptions = {
  allowedActions: string[];
  forbiddenActions: string[];
  stopConditions: string[];
};

export type KanbanAutonomyPolicy = {
  levelLabel: string;
  taskSpecificPolicy: KanbanPolicyExceptions;
  compactSafetySummary: string;
  gates: string[];
  canDispatchWhenSchedulerExists: boolean;
  controlState: KanbanAutonomyControlState;
  controlReason: string;
};

type KnownAutonomyLevel = "A0" | "A1" | "A2" | "A3";

const LEVEL_INFO: Record<
  KnownAutonomyLevel,
  { name: string; allowed: string[]; forbidden: string[]; stops: string[] }
> = {
  A0: {
    name: "Manual/guided",
    allowed: ["Observe board state", "Summarize evidence", "Suggest next step"],
    forbidden: ["Code changes", "Repo mutation", "PR actions", "Merge/deploy actions"],
    stops: ["Any code or repo mutation is needed"],
  },
  A1: {
    name: "Research/spec",
    allowed: ["Read docs/files", "Write task artifacts", "Propose plans or follow-up tasks"],
    forbidden: ["Code changes", "Repo branch/PR actions", "Merge/deploy actions"],
    stops: ["Implementation changes are needed", "Repo or PR action is needed"],
  },
  A2: {
    name: "Local implementation",
    allowed: [
      "Edit code/docs in allowed scope",
      "Run local validation",
      "Update task files and handoff",
    ],
    forbidden: [
      "PR creation/update unless explicitly approved",
      "Merge/deploy actions",
      "Protected branch operations",
      "Bypass failed guardrails",
    ],
    stops: ["PR action is needed", "Guardrail fails", "Scope or branch state is ambiguous"],
  },
  A3: {
    name: "End-to-end autonomous",
    allowed: [
      "Edit code/docs in allowed scope",
      "Run local validation",
      "Create/update a task PR when repo policy permits",
      "Merge a clean green PR and monitor configured push-triggered CI/CD when no applicable gate or prohibition exists",
      "Update task files and handoff",
    ],
    forbidden: [
      "Manual deploy/release or production mutation outside explicit task scope",
      "Fleet rollout/reprovision outside explicit task scope",
      "Protected branch bypass/direct push",
      "Bypass failed guardrails",
      "Resolve ambiguous failures without operator input",
    ],
    stops: [
      "A selected HITL gate or explicit task/repo prohibition applies",
      "Manual production or fleet action is needed",
      "Guardrail fails",
      "Review or policy is ambiguous",
    ],
  },
};

export const KANBAN_COMPACT_SAFETY_GATES =
  "ordinary checked merge-triggered CI/CD follows selected HITL gates and task/repo policy; no manual deploy/release/production mutation or fleet rollout outside explicit task scope, protected-branch bypasses/direct pushes, or failed-guardrail bypasses; lifecycle Done is an attributed judgment, not evidence certification or follow-on authority; stop for unclear scope, unsafe branch state, missing credentials/network, failures requiring an operator scope/safety decision, or explicit operator gates; failed local validation/smoke blocks delivery, not authorized diagnosis or bounded necessary repair.";

const ONE_CLICK_POLICY_BOILERPLATE_PREFIXES = [
  "read task files; lock/activate",
  "deploy; protected branch changes; bypass failed guardrails",
  "merge/deploy/release actions",
  "unclear task scope; unsafe branch state",
];

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

function normalizedLevel(value: string | null | undefined): KnownAutonomyLevel {
  const upper = normalize(value).toUpperCase();
  if (upper === "A1" || upper.includes("RESEARCH")) return "A1";
  if (upper === "A2" || upper.includes("LOCAL")) return "A2";
  if (
    upper === "A3" ||
    upper.includes("PR-PREP") ||
    upper.includes("PR PREP") ||
    upper.includes("END-TO-END")
  )
    return "A3";
  return "A0";
}

function normalizePolicyItem(value: string) {
  return normalize(value).replace(/\s+/g, " ").toLowerCase();
}

function isGenericPolicyItem(value: string, defaults: string[]) {
  const normalized = normalizePolicyItem(value);
  return (
    defaults.some((item) => normalizePolicyItem(item) === normalized) ||
    ONE_CLICK_POLICY_BOILERPLATE_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

function taskSpecificList(overrides: string[] | null | undefined, defaults: string[]) {
  const next = (overrides ?? [])
    .map(normalize)
    .filter(Boolean)
    .filter((item) => !isGenericPolicyItem(item, defaults));
  return Array.from(new Set(next));
}

export function buildTaskSpecificKanbanPolicy(
  metadata: KanbanMetadata | null | undefined,
): KanbanPolicyExceptions {
  const levelInfo = LEVEL_INFO[normalizedLevel(metadata?.autonomyLevel)];
  return {
    allowedActions: taskSpecificList(metadata?.allowedActions, levelInfo.allowed),
    forbiddenActions: taskSpecificList(metadata?.forbiddenActions, levelInfo.forbidden),
    stopConditions: taskSpecificList(metadata?.stopConditions, levelInfo.stops),
  };
}

function hasGuardrailStatus(
  guardrails: KanbanGuardrail[],
  statuses: Array<ReturnType<typeof getKanbanGuardrailStatus>>,
) {
  return guardrails.some((guardrail) => statuses.includes(getKanbanGuardrailStatus(guardrail)));
}

function laneGate(laneId: KanbanLaneId, level: KnownAutonomyLevel) {
  if (laneId === "done") return "Task is already done; autonomous dispatch is not applicable.";
  if (laneId === "integrate" && level !== "A3")
    return "Integrate lane requires A3 end-to-end autonomy or guided operator control.";
  if (laneId === "review-pr" && level !== "A3") {
    return "Review/PR lane requires A3 end-to-end autonomy or guided operator control.";
  }
  if (laneId === "coding" && (level === "A0" || level === "A1")) {
    return "Implementation lane requires A2/A3 local implementation authority.";
  }
  return null;
}

function branchPrGates(laneId: KanbanLaneId, branchPr: KanbanBranchPrSnapshot | null | undefined) {
  if (!branchPr) return [];
  const gates: string[] = [];
  if (branchPr.dirtyTone === "dirty") {
    gates.push("Dirty working tree requires operator review before autonomous resume.");
  }
  if (/differs from recorded feature branch/i.test(branchPr.targetConfidenceLabel)) {
    gates.push("Recorded feature branch does not match the active git root.");
  }
  if (laneId === "review-pr" && branchPr.prStateLabel === "No PR recorded") {
    gates.push("Review/PR lane needs PR metadata before autonomous PR-gate work.");
  }
  return gates;
}

export function buildKanbanAutonomyPolicy({
  metadata,
  laneId,
  branchPr,
}: {
  metadata: KanbanMetadata | null;
  laneId: KanbanLaneId;
  branchPr?: KanbanBranchPrSnapshot | null;
}): KanbanAutonomyPolicy {
  const level = normalizedLevel(metadata?.autonomyLevel);
  const taskSpecificPolicy = buildTaskSpecificKanbanPolicy(metadata);
  const guardrails = metadata?.guardrails ?? [];
  const gates = [
    !metadata ? "No kanban.json autonomy policy recorded." : null,
    level === "A0" ? "A0/manual tasks cannot be dispatched autonomously." : null,
    hasGuardrailStatus(guardrails, ["failed"])
      ? "Failed guardrail blocks autonomous dispatch."
      : null,
    hasGuardrailStatus(guardrails, ["needs-operator"])
      ? "Guardrail needs operator input before autonomous dispatch."
      : null,
    laneGate(laneId, level),
    ...branchPrGates(laneId, branchPr),
  ].filter((gate): gate is string => Boolean(gate));
  const canDispatchWhenSchedulerExists = gates.length === 0;
  const needsOperator = gates.some((gate) => /operator|approval|guardrail/i.test(gate));

  return {
    levelLabel: level,
    taskSpecificPolicy,
    compactSafetySummary: KANBAN_COMPACT_SAFETY_GATES,
    gates,
    canDispatchWhenSchedulerExists,
    controlState: canDispatchWhenSchedulerExists
      ? "placeholder"
      : needsOperator
        ? "needs-operator"
        : "gated",
    controlReason: canDispatchWhenSchedulerExists
      ? "Eligible by policy for a bounded dispatcher workflow run."
      : gates.join(" "),
  };
}
