import type { KanbanMetadata } from "../../../shared/kanban";

/** Phase intent is explicit metadata; progress and narrative are never inputs. */
export function isRunningPhase(metadata: KanbanMetadata): boolean {
  const { currentLane: lane, substate } = metadata;
  return (
    (["Coding", "QA", "Review/PR", "Integrate"].includes(lane) && substate === "Running") ||
    (lane === "Review/PR" && ["PR open", "Runner merge pending"].includes(substate ?? ""))
  );
}

export function phaseDiagnostic(metadata: KanbanMetadata): string | null {
  const { currentLane: lane, substate, scheduler } = metadata;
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
