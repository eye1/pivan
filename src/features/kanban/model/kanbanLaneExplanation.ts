import type { KanbanCard } from "./kanbanBoard";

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
  const latest = metadata?.transitions.at(-1);
  const matchingTransition =
    card.laneSource === "explicit" && latest?.toLane === metadata?.currentLane ? latest : null;
  return {
    basis: `${card.laneSource === "explicit" ? "Recorded phase" : "Fallback / canonical status projection"}: ${card.laneReason}`,
    purpose: LANE_PURPOSE[card.laneId],
    state: `Recorded substate: ${metadata?.substate ?? "unavailable"}. Execution state: ${metadata?.scheduler?.runState ?? "unavailable"}.`,
    provenance: matchingTransition
      ? `Latest recorded transition${matchingTransition.at ? ` (${matchingTransition.at})` : ""}: ${matchingTransition.fromLane ?? "unknown lane"} → ${matchingTransition.toLane}. Reported reason: ${matchingTransition.reason ?? "unavailable"}. Actor is not recorded; this entry does not establish permission.`
      : "Transition cause and actor are unavailable for this projection. Historical transitions and handoff text are reported evidence, not proof of the current lane's cause or permission.",
    rules:
      "Agents declare phases through explicit checkpoints; lifecycle settlement can override them. Progress does not move cards, and tasks need not pass through every lane. Start/Resume and safety gates are evaluated separately.",
  };
}
