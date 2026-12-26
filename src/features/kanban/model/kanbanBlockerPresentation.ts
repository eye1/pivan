export type KanbanBlockerPresentationInput = {
  workflowEligibilityReasons: string[];
  dispatcherEligibilityReasons: string[];
  autonomyGates: string[];
  metadataWarnings: string[];
};

export type KanbanBlockerPresentation = {
  actionableBlockers: string[];
  normalStateReasons: string[];
  advancedDiagnostics: string[];
  suppressedDuplicates: string[];
};

type PresentationSource =
  "workflow-eligibility" | "dispatcher-eligibility" | "autonomy-gate" | "metadata-warning";

type PresentationCandidate = {
  reason: string;
  source: PresentationSource;
};

function normalizedReason(reason: string) {
  return reason.trim().replace(/\s+/g, " ").toLowerCase();
}

function isActiveRunState(reason: string) {
  return /(?:task|workflow) run .+ is already active\.?$/i.test(reason.trim());
}

function isFinishedStateReason({ reason, source }: PresentationCandidate) {
  if (source === "dispatcher-eligibility") {
    return (
      reason.trim() === "Task lifecycle status is not dispatchable: ✅ Done." ||
      reason.trim() === "Task lifecycle status is not dispatchable: ❌ Cancelled." ||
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

function actionableSemanticKey(reason: string) {
  const normalized = normalizedReason(reason);
  if (normalized.includes("guardrail")) return "guardrail";

  const lane = /\b(coding|implementation|integrate|review\/pr|done) lane\b/.exec(normalized)?.[1];
  if (lane) return `lane:${lane === "implementation" ? "coding" : lane}`;

  if (
    normalized.includes("autonomy level") ||
    normalized.includes("a0/manual") ||
    /requires a[123]/.test(normalized)
  ) {
    return "autonomy-authority";
  }

  return normalized.replace(/workflow run [^ ]+/, "workflow run <id>");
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
    normalStateReasons: [],
    advancedDiagnostics: [],
    suppressedDuplicates: [],
  };
  const actionableKeys = new Set<string>();

  for (const candidate of candidates(input)) {
    const reason = candidate.reason.trim();
    if (!reason) continue;

    if (
      isActiveRunState(reason) ||
      reason === "No kanban.json autonomy policy recorded." ||
      isFinishedStateReason(candidate)
    ) {
      presentation.normalStateReasons.push(reason);
      continue;
    }

    if (candidate.source === "metadata-warning" || isBranchDiagnostic(reason)) {
      presentation.advancedDiagnostics.push(reason);
      continue;
    }

    const semanticKey = actionableSemanticKey(reason);
    if (actionableKeys.has(semanticKey)) {
      presentation.suppressedDuplicates.push(reason);
      continue;
    }

    actionableKeys.add(semanticKey);
    presentation.actionableBlockers.push(reason);
  }

  return presentation;
}
