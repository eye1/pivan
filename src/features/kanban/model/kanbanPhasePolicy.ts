import type { KanbanMetadata } from "../../../shared/kanban";

/** Read-only evidence projection. It never grants native or delivery authority. */
function localValidationProjection(
  metadata: KanbanMetadata,
): { summary: string; blocked: boolean } | null {
  const journal = metadata.localValidation;
  if (!journal) return null;
  if (journal.version === 2) {
    const result = metadata.localEvidenceAssessment;
    return result
      ? { summary: result.summary, blocked: result.blocked }
      : {
          summary:
            "Local evidence assessment unavailable; refresh through the compatible app helper. No check pass is inferred.",
          blocked: true,
        };
  }
  // Transitional journal1 executable policy: T1110 deletes it, not historical readers.
  // Fresh durable profiles never use these predicates.
  const latest = new Map(journal.observations.map((item) => [item.requirementId, item]));
  const generation = Math.max(0, ...journal.observations.map((item) => item.failureGeneration));
  const pending: string[] = [];
  const passed: string[] = [];
  const kinds = new Set(journal.requirements.map((item) => item.kind));
  const exceptionFor = (checkId: string, observationId: string | undefined) =>
    journal.exceptions?.find(
      (item) =>
        item.requirementId === checkId &&
        item.failedObservation === observationId &&
        item.allowedScopes.includes("merge-close"),
    );
  for (const kind of ["final-validation", "smoke"] as const) {
    if (!kinds.has(kind)) pending.push(`${kind} not recorded`);
  }
  for (const check of journal.requirements) {
    const observation = latest.get(check.id);
    const exception = exceptionFor(check.id, observation?.requestId);
    if (!observation) pending.push(`${check.id}: missing`);
    else if (observation.outcome !== "passed" && exception)
      passed.push(`${check.id}: operator-approved exception (not passed)`);
    else if (observation.outcome !== "passed") pending.push(`${check.id}: ${observation.outcome}`);
    else if (observation.failureGeneration !== generation)
      pending.push(`${check.id}: predates newer failure`);
    else if (
      observation.taskPath !== metadata.scheduler?.taskPath ||
      observation.runId !== metadata.scheduler?.runId ||
      observation.rpcSessionId !== metadata.scheduler?.piSession?.trim().split(/\s+/)[0] ||
      observation.sessionPath !== metadata.scheduler?.piSessionPath
    )
      pending.push(`${check.id}: different worker ownership; revalidation required`);
    else passed.push(`${check.id}: passed (${observation.provenance})`);
  }
  if (
    journal.legacyFailure &&
    !journal.requirements.some((check) => {
      const result = latest.get(check.id);
      const exception = exceptionFor(check.id, result?.requestId);
      return (
        check.kind === "final-validation" &&
        result !== undefined &&
        result.failureGeneration === generation &&
        result.supersedesLegacy === journal.legacyFailure &&
        (result.outcome === "passed" || exception !== undefined)
      );
    })
  )
    pending.push("legacy local failure unresolved");
  const execution =
    metadata.schemaVersion === 3
      ? "Connection is shown separately from the recorded worker outcome; no new Start/Resume is implied."
      : metadata.scheduler?.runState === "running"
        ? "Same worker remains active for authorized repair; no new Start/Resume is implied."
        : "Worker execution is separately stopped or gated; inspect its recorded state.";
  const reports = [...latest.values()].filter((item) => item.provenance === "worker-report").length;
  return {
    blocked: pending.length > 0,
    summary: pending.length
      ? `Local validation: ${[...passed, ...pending].join("; ")}. Delivery blocked. ${execution}`
      : `Recorded local checks passed${reports ? ` (${reports} worker-reported, not native-executed)` : ""}. Current source, remaining work and delivery gates still require verification. ${execution}`,
  };
}

export function localValidationSummary(
  metadata: KanbanMetadata,
  historical = false,
): string | null {
  const journal = metadata.localValidation;
  if (historical && journal) {
    const definitions = new Map(journal.requirements.map((item) => [item.id, item]));
    const latest = new Map(journal.observations.map((item) => [item.requirementId, item]));
    const facts = [...latest.values()].map(
      (item) =>
        `${definitions.get(item.requirementId)?.kind ?? item.requirementId}: ${item.outcome} (${item.provenance})`,
    );
    return `Historical local evidence: ${facts.join("; ") || "no observations"}. Retained artifacts/provenance only; not reassessed for current delivery or execution.`;
  }
  return localValidationProjection(metadata)?.summary ?? null;
}

/** Phase intent is explicit metadata; progress and narrative are never inputs. */
export function isRunningPhase(metadata: KanbanMetadata): boolean {
  const { currentLane: lane, substate } = metadata;
  if (metadata.schemaVersion === 3) return false; // No phase/worker tuple in v3.
  return (
    (["Coding", "QA", "Review/PR", "Integrate"].includes(lane) && substate === "Running") ||
    (lane === "Review/PR" && ["PR open", "Runner merge pending"].includes(substate ?? ""))
  );
}

export function phaseDiagnostic(metadata: KanbanMetadata): string | null {
  const { currentLane: lane, substate, scheduler } = metadata;
  if (metadata.schemaVersion === 3) {
    return ["Done", "Cancelled"].includes(lane) || substate === "Complete"
      ? "Terminal Kanban claim conflicts with unfinished checklist; use canonical lifecycle tooling."
      : null;
  }
  const run = scheduler?.runState;
  const repair =
    "Reread task state and record an explicit checklist checkpoint or lifecycle transition.";
  if (["Done", "Cancelled"].includes(lane) || substate === "Complete") {
    return `Terminal Kanban claim conflicts with unfinished checklist. ${repair}`;
  }
  if (substate === "Done evidence pending") {
    if (lane !== "Review/PR" || run !== "succeeded") {
      return `Done evidence pending requires Review/PR and succeeded. ${repair}`;
    }
    const openPr = metadata.repositories.some((repo) =>
      repo.pullRequests.some((pr) => (pr.state ?? "").toUpperCase() !== "MERGED"),
    );
    if (localValidationProjection(metadata)?.blocked) {
      return `Completion claim conflicts with local check evidence. Run the terminal verifier. ${repair}`;
    }
    if (openPr || metadata.guardrails.some((guardrail) => guardrail.status === "failed")) {
      return `Completion claim conflicts with an unmerged PR or failed guardrail. Run the terminal verifier. ${repair}`;
    }
    // Pending hosted CI and saved gates are evaluated by the terminal verifier,
    // including its existing explicit override semantics; not by this projection.
    return null;
  }
  if (run === "succeeded") return `Settled run lacks canonical pending-evidence state. ${repair}`;
  if (lane === "Review/PR" && substate === "PR open" && run === "needs-operator") return null;
  if (isRunningPhase(metadata)) {
    if (run && run !== "running" && run !== "handoff-writing") {
      return `Running phase conflicts with scheduler ${run}. ${repair}`;
    }
    if (scheduler?.stopRequested || scheduler?.pauseRequested) {
      return `Stop/pause request takes precedence over running phase. ${repair}`;
    }
    return null;
  }
  if (["Running", "PR open", "Runner merge pending"].includes(substate ?? "")) {
    return `Incompatible lane/substate ${lane}/${substate}. ${repair}`;
  }
  // Historical schema-v1 substates remain readable; lifecycle overlays still
  // represent stopped/failed/operator outcomes without guessing a new phase.
  if (
    metadata.warnings.length > 0 &&
    metadata.warnings.some((warning) => /parse|schema|malformed/i.test(warning))
  ) {
    return `Kanban metadata diagnostics: ${metadata.warnings.join("; ")}. ${repair}`;
  }
  return null;
}
