import type { KanbanCard } from "./kanbanBoard";
import { isActiveDispatcherRun } from "../domain/eligibility";
import { localValidationSummary } from "./kanbanPhasePolicy";

export type KanbanBlockerPresentationInput = {
  context?: Pick<KanbanCard, "laneId" | "laneSource" | "metadata"> &
    Partial<Pick<KanbanCard, "status">>;
  workflowEligibilityReasons: string[];
  dispatcherEligibilityReasons: string[];
  autonomyGates: string[];
  metadataWarnings: string[];
};

export type KanbanBlockerPresentation = {
  actionableBlockers: string[];
  contextualReasons: string[];
  rawDiagnostics: string[];
  normalStateReasons: string[];
  advancedDiagnostics: string[];
  suppressedDuplicates: string[];
};

type PresentationSource =
  | "workflow-eligibility"
  | "dispatcher-eligibility"
  | "autonomy-gate"
  | "metadata-warning";

type PresentationCandidate = {
  reason: string;
  source: PresentationSource;
};

const LANE_PURPOSE = {
  intake: "Intake records work awaiting execution.",
  coding: "Implementation records source or task work in progress.",
  qa: "QA records validation or smoke work, not proof that checks passed.",
  "review-pr":
    "Review/PR records PR work or a lifecycle hold, including failures and pending close evidence. A PR is not required merely to display this lane.",
  integrate:
    "Integrate records integration work, not merge, deploy or close permission. Dispatcher admission is a separate restriction.",
  done: "Done reflects the canonical terminal task status; lane metadata alone cannot complete a task.",
} satisfies Record<KanbanCard["laneId"], string>;

/** Explain projected facts only; never infer an actor, permission or transition from prose. */
export function deriveKanbanLaneExplanation(card: KanbanCard) {
  const metadata = card.metadata;
  const localChecks = metadata ? localValidationSummary(metadata, card.status === "done") : null;
  const transitions = metadata?.transitions ?? [];
  const latest = transitions[transitions.length - 1];
  const matchingTransition =
    card.laneSource === "explicit" && latest?.toLane === metadata?.currentLane ? latest : null;
  return {
    basis: `${card.laneSource === "explicit" ? "Recorded phase" : "Fallback / canonical status projection"}: ${card.laneReason}`,
    purpose: LANE_PURPOSE[card.laneId],
    state: `Recorded substate: ${metadata?.substate ?? "unavailable"}. Execution state: ${metadata?.scheduler?.runState ?? "unavailable"}.${localChecks ? ` ${localChecks}` : ""}`,
    provenance: matchingTransition
      ? `Latest recorded transition${matchingTransition.at ? ` (${matchingTransition.at})` : ""}: ${matchingTransition.fromLane ?? "unknown lane"} → ${matchingTransition.toLane}. Reported reason: ${matchingTransition.reason ?? "unavailable"}. Actor is not recorded; this entry does not establish permission.`
      : "Transition cause and actor are unavailable for this projection. Historical transitions and handoff text are reported evidence, not proof of the current lane's cause or permission.",
    rules:
      metadata?.schemaVersion === 3
        ? `Agents explicitly declare/reaffirm phases. Last declaration: ${metadata.phaseDeclaredAt ?? "not yet declared"}. Worker settlement, CI and Resume preserve the declared phase; canonical Done/Cancelled status controls terminal display. Progress never moves cards; gates remain independent.`
        : "Agents declare phases through explicit checkpoints; lifecycle settlement can override them. Progress does not move cards, and tasks need not pass through every lane. Start/Resume and safety gates are evaluated separately.",
  };
}

function normalizedReason(reason: string) {
  return reason.trim().replace(/\s+/g, " ").toLowerCase();
}

function isActiveRunState(reason: string) {
  return /(?:task|workflow) run .+ is already active\.?$/i.test(reason.trim());
}

function isDoneStateReason({ reason, source }: PresentationCandidate) {
  if (source === "dispatcher-eligibility") {
    return (
      reason.trim() === "Task lifecycle status is not dispatchable: ✅ Done." ||
      reason.trim() === "Done lane remains operator-only."
    );
  }
  return (
    source === "autonomy-gate" &&
    reason.trim() === "Task is already done; autonomous dispatch is not applicable."
  );
}

function isBranchDiagnostic(reason: string) {
  return (
    /^dirty working tree requires operator review before autonomous resume\.?$/i.test(
      reason.trim(),
    ) || /^recorded feature branch does not match the active git root\.?$/i.test(reason.trim())
  );
}

const MISSING_PR = "Review/PR lane needs PR metadata before autonomous PR-gate work.";

function contextualReason(
  candidate: PresentationCandidate,
  context: KanbanBlockerPresentationInput["context"],
): { text: string; informational: boolean } | null {
  if (!context) return null;
  const { metadata, laneId, laneSource } = context;
  if (
    candidate.source === "dispatcher-eligibility" &&
    candidate.reason === "Integrate lane remains operator-only."
  ) {
    const active = isActiveDispatcherRun(metadata?.scheduler?.runState ?? "");
    return {
      text:
        "Dispatcher admission: Integrate is excluded by the dispatcher eligibility policy, including at A3. " +
        (active
          ? "This does not order the existing worker to stop or authorize another worker. Follow its recorded handoff and safety gates."
          : "A new dispatcher Start is restricted. Review the task handoff and applicable operator gates; A3 alone does not grant Start or Resume permission."),
      informational: active,
    };
  }
  if (candidate.source === "autonomy-gate" && candidate.reason === MISSING_PR) {
    const definitePrWork =
      laneSource === "explicit" &&
      laneId === "review-pr" &&
      ["PR open", "Runner merge pending"].includes(metadata?.substate ?? "");
    return definitePrWork
      ? {
          text: "PR-gate work: the recorded PR-work state has no PR metadata. Record the task-linked repository PR evidence before evaluating its PR gate; the lane alone does not prove a PR exists.",
          informational: false,
        }
      : {
          text: "Conditional PR prerequisite: autonomous PR-gate work needs task-linked PR metadata. Missing PR metadata does not establish the cause of this lane or hold; inspect the recorded substate and handoff before treating it as PR work.",
          informational: true,
        };
  }
  return null;
}

function addRecordedGates(
  presentation: KanbanBlockerPresentation,
  context: KanbanBlockerPresentationInput["context"],
) {
  const metadata = context?.metadata;
  if (!metadata) return;
  const run = metadata.scheduler?.runState;
  const historical = context?.status === "done";
  const localChecks = localValidationSummary(metadata, historical);
  if (localChecks) presentation.contextualReasons.push(localChecks);
  if (historical) return; // Completed artifacts do not create current executable gates.
  if (
    ["failed", "blocked", "needs-operator", "timeout", "cancelled"].includes(run ?? "") ||
    ["Needs operator", "Blocked", "Validation failed", "CI failed"].includes(
      metadata.substate ?? "",
    )
  ) {
    presentation.actionableBlockers.push(
      metadata.schemaVersion === 3
        ? `Recorded work condition: ${metadata.substate}. Worker outcome: ${run ?? "unavailable"}. These are independent facts; inspect the underlying gate/evidence, not the lane, before acting.`
        : `Recorded execution hold: ${run ?? "execution state unavailable"}${metadata.substate ? ` (substate: ${metadata.substate})` : ""}. Inspect the handoff, outcome and evidence for the cause and required resolution; the lane alone does not identify it.`,
    );
  }
  const gates = metadata.hitlGates;
  const selected = [
    { selected: gates?.qaManualSmoke, lane: "qa", action: "QA/manual smoke" },
    { selected: gates?.reviewPr, lane: "review-pr", action: "PR review before merge" },
    { selected: gates?.deployRelease, lane: "integrate", action: "deploy/release" },
  ];
  for (const gate of selected) {
    if (!gate.selected) continue;
    const current = context?.laneSource === "explicit" && context.laneId === gate.lane;
    const list = current ? presentation.actionableBlockers : presentation.contextualReasons;
    list.push(
      `Selected human gate — ${gate.action}: operator approval is required before that action. A lane declaration or A3 does not waive it.`,
    );
  }
}

function candidates(input: KanbanBlockerPresentationInput): PresentationCandidate[] {
  return [
    ...input.workflowEligibilityReasons.map((reason) => ({
      reason,
      source: "workflow-eligibility" as const,
    })),
    ...input.dispatcherEligibilityReasons.map((reason) => ({
      reason,
      source: "dispatcher-eligibility" as const,
    })),
    ...input.autonomyGates.map((reason) => ({ reason, source: "autonomy-gate" as const })),
    ...input.metadataWarnings.map((reason) => ({ reason, source: "metadata-warning" as const })),
  ];
}

export function deriveKanbanBlockerPresentation(
  input: KanbanBlockerPresentationInput,
): KanbanBlockerPresentation {
  const presentation: KanbanBlockerPresentation = {
    actionableBlockers: [],
    contextualReasons: [],
    rawDiagnostics: [],
    normalStateReasons: [],
    advancedDiagnostics: [],
    suppressedDuplicates: [],
  };
  const actionableKeys = new Set<string>();

  for (const candidate of candidates(input)) {
    const reason = candidate.reason.trim();
    if (!reason) continue;
    presentation.rawDiagnostics.push(`${candidate.source}: ${reason}`);
    const contextual = contextualReason({ ...candidate, reason }, input.context);
    if (contextual) {
      const list = contextual.informational
        ? presentation.contextualReasons
        : presentation.actionableBlockers;
      if (!list.includes(contextual.text)) list.push(contextual.text);
      continue;
    }

    if (
      isActiveRunState(reason) ||
      reason === "No kanban.json autonomy policy recorded." ||
      isDoneStateReason(candidate)
    ) {
      presentation.normalStateReasons.push(reason);
      continue;
    }

    if (candidate.source === "metadata-warning" || isBranchDiagnostic(reason)) {
      presentation.advancedDiagnostics.push(reason);
      continue;
    }

    // Different policy sources/actions (even within one lane) are not interchangeable.
    const semanticKey = `${candidate.source}:${normalizedReason(reason)}`;
    if (actionableKeys.has(semanticKey)) {
      presentation.suppressedDuplicates.push(reason);
      continue;
    }

    actionableKeys.add(semanticKey);
    presentation.actionableBlockers.push(reason);
  }

  addRecordedGates(presentation, input.context);
  return presentation;
}
