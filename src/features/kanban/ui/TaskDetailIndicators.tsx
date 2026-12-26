import type { ReactNode } from "react";
import type { TaskSummary } from "../../../types";
import type { TaskSessionDetails } from "../../../shared/kanban";

const verdictLabels = {
  keep: "Review: Keep",
  followUp: "Review: Follow up",
  reconsider: "Review: Reconsider",
  recorded: "Reviewed",
};

export type TaskIndicator = "review" | "friction";

export function TaskDetailIndicators({
  task,
  reviewed,
  cancelled,
  onOpen,
  children,
}: {
  task: TaskSummary;
  reviewed?: TaskSessionDetails["reviewed"];
  cancelled: boolean;
  onOpen: (indicator: TaskIndicator) => void;
  children?: ReactNode;
}) {
  const verdict = task.reviewVerdict ?? (task.hasReview ? "recorded" : undefined);
  const review = verdict ? (
    <button
      type="button"
      className="secondary-button compact-button"
      onClick={() => onOpen("review")}
    >
      {verdictLabels[verdict]}
    </button>
  ) : reviewed === "yes" ? (
    "Reviewed"
  ) : reviewed === "notNeeded" ? (
    "Review: Not needed"
  ) : !cancelled && reviewed === "unknown" ? (
    "Review: Unknown"
  ) : !cancelled && reviewed === "no" ? (
    "Not reviewed"
  ) : null;

  const total = task.frictionCount ?? 0;
  const unprocessed = task.unprocessedFrictionCount;
  const hasFriction = total > 0 && unprocessed != null;
  if (!review && !hasFriction && !children) return null;

  return (
    <section
      className="kanban-task-indicators"
      aria-label={review || hasFriction ? "Indicators" : "Session actions"}
    >
      {typeof review === "string" ? <span>{review}</span> : review}
      {hasFriction && (
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => onOpen("friction")}
        >
          {unprocessed > 0 && (
            <span className="kanban-task-indicator-warning" aria-hidden="true">
              !
            </span>
          )}
          Friction: {total - unprocessed} of {total} processed
        </button>
      )}
      {children}
    </section>
  );
}
