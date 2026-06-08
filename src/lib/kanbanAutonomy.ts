import type { KanbanGuardrail, KanbanMetadata } from "../types";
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
  modeLabel: string;
  levelLabel: string;
  levelName: string;
  lanePersona: string;
  timeBudgetLabel: string;
  allowedActions: string[];
  forbiddenActions: string[];
  stopConditions: string[];
  taskSpecificPolicy: KanbanPolicyExceptions;
  compactSafetySummary: string;
  handoffTemplate: string;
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
    name: "PR-prep autonomous",
    allowed: [
      "Edit code/docs in allowed scope",
      "Run local validation",
      "Prepare branch/PR draft when repo policy permits",
      "Update task files and handoff",
    ],
    forbidden: [
      "Merge/deploy/release actions",
      "Protected branch bypass",
      "Bypass failed guardrails",
      "Resolve ambiguous failures without operator input",
    ],
    stops: ["Merge/deploy/release is needed", "Guardrail fails", "Review or policy is ambiguous"],
  },
};

const PERSONA_BY_LANE: Record<KanbanLaneId, string> = {
  intake: "Planner",
  plan: "Planner",
  analysis: "Analyst",
  coding: "Coder",
  qa: "QA reviewer",
  "review-pr": "Integrator",
  integrate: "Integrator",
  done: "Observer",
};

const HANDOFF_TEMPLATE_BY_PERSONA: Record<string, string> = {
  Planner:
    "Update kanban.md lane/substate and handoff before exit; include goal, scope boundaries, acceptance criteria, risks, and the next analysis/coding prompt.",
  Analyst:
    "Update kanban.md handoff before exit; include findings, chosen approach, files to edit, commands to run, stop conditions, and open questions.",
  Coder:
    "Update kanban.md handoff and guardrails before exit; include changed files, validation run, dirty/branch state, next QA action, and stop/rollback concerns.",
  "QA reviewer":
    "Update guardrails and handoff before exit; include commands/smoke evidence, pass/fail/skip reasons, and structured pushback fields for any return transition.",
  Integrator:
    "Update branch/PR, guardrails, approvals, and handoff before exit; include PR/CI/review state and never merge/deploy without explicit operator approval.",
  Observer:
    "Do not mutate closed work; summarize completion evidence and only suggest follow-up tasks if new risk appears.",
};

export const KANBAN_COMPACT_SAFETY_GATES =
  "no deploys, protected-branch changes, failed-guardrail bypasses, or lifecycle Done without evidence; stop for unclear scope, unsafe branch state, missing credentials/network, validation/CI/smoke failures needing judgment, or explicit operator gates.";

const ONE_CLICK_POLICY_BOILERPLATE_PREFIXES = [
  "read task files; lock/activate",
  "deploy; protected branch changes; bypass failed guardrails",
  "unclear task scope; unsafe branch state",
];

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

function normalizedLevel(value: string | null | undefined): KnownAutonomyLevel {
  const upper = normalize(value).toUpperCase();
  if (upper === "A1" || upper.includes("RESEARCH")) return "A1";
  if (upper === "A2" || upper.includes("LOCAL")) return "A2";
  if (upper === "A3" || upper.includes("PR-PREP") || upper.includes("PR PREP")) return "A3";
  return "A0";
}

function mergeList(defaults: string[], overrides: string[] | null | undefined) {
  const next = [...defaults, ...(overrides ?? [])].map(normalize).filter(Boolean);
  return Array.from(new Set(next));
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
  if (laneId === "integrate")
    return "Integrate lane contains merge/build/deploy gates and requires operator approval.";
  if (laneId === "review-pr" && level !== "A3") {
    return "Review/PR lane requires A3 PR-prep autonomy or guided operator control.";
  }
  if (laneId === "coding" && (level === "A0" || level === "A1")) {
    return "Coding lane requires A2/A3 local implementation authority.";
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
  const levelInfo = LEVEL_INFO[level];
  const modeLabel = normalize(metadata?.modeType) || "Projection only";
  const lanePersona = normalize(metadata?.lanePersona) || PERSONA_BY_LANE[laneId];
  const handoffTemplate =
    HANDOFF_TEMPLATE_BY_PERSONA[lanePersona] ??
    "Update kanban.md lane/substate/handoff/guardrails before exit and include the next resume prompt.";
  const allowedActions = mergeList(levelInfo.allowed, metadata?.allowedActions);
  const forbiddenActions = mergeList(levelInfo.forbidden, metadata?.forbiddenActions);
  const stopConditions = mergeList(levelInfo.stops, metadata?.stopConditions);
  const taskSpecificPolicy = buildTaskSpecificKanbanPolicy(metadata);
  const guardrails = metadata?.guardrails ?? [];
  const gates = [
    !metadata ? "No kanban.md autonomy policy recorded." : null,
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
    modeLabel,
    levelLabel: level,
    levelName: levelInfo.name,
    lanePersona,
    timeBudgetLabel: normalize(metadata?.timeBudget) || "No explicit time/budget limit recorded",
    allowedActions,
    forbiddenActions,
    stopConditions,
    taskSpecificPolicy,
    compactSafetySummary: KANBAN_COMPACT_SAFETY_GATES,
    handoffTemplate,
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
