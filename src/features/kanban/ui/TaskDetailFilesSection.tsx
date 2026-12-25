import type { TaskSummary } from "../../../types";

export function TaskDetailFilesSection({
  task,
  hasMetadata,
  onOpenArtifact,
}: {
  task: TaskSummary;
  hasMetadata: boolean;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
}) {
  return (
    <section className="kanban-detail-section kanban-task-files-section">
      <h3>Task files</h3>
      <p>
        {task.lock
          ? `Assigned to ${task.lock.owner} since ${task.lock.started}.`
          : "No recorded assignment."}
      </p>
      <div className="kanban-detail-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => onOpenArtifact(task, "checklist.md")}
        >
          Checklist
        </button>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => onOpenArtifact(task, "plan.md")}
        >
          Plan
        </button>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => onOpenArtifact(task, "trace.md")}
        >
          Trace
        </button>
        {task.hasTechSpec ? (
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "tech-spec.md")}
          >
            Tech Spec
          </button>
        ) : null}
        {task.hasReview ? (
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "review.md")}
          >
            Review
          </button>
        ) : null}
        {hasMetadata ? (
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "kanban.json")}
          >
            kanban.json
          </button>
        ) : null}
      </div>
      <p className="kanban-branch-muted">
        Checklist remains the lifecycle source of truth; kanban.json is operational run state.
      </p>
    </section>
  );
}
