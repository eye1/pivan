import { useMemo, useState } from "react";
import type { GuidedCreateTaskIntake } from "../lib/guidedTaskCreation";
import { validateGuidedCreateTaskIntake } from "../lib/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";

type GuidedCreateTaskStage = "draft" | "starting" | "failed";

export function GuidedCreateTaskModal({
  workspace,
  onCancel,
  onStart,
}: {
  workspace: WorkspaceSummary | null;
  onCancel: () => void;
  onStart: (intake: GuidedCreateTaskIntake) => Promise<void>;
}) {
  const defaultEpicId = workspace?.epics[0]?.id ?? "";
  const [idea, setIdea] = useState("");
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [epicId, setEpicId] = useState(defaultEpicId);
  const [proposedEpicName, setProposedEpicName] = useState("");
  const [stage, setStage] = useState<GuidedCreateTaskStage>("draft");
  const [error, setError] = useState<string | null>(null);

  const intake: GuidedCreateTaskIntake = useMemo(
    () => ({
      idea,
      target:
        targetMode === "existing"
          ? { mode: "existing", epicId }
          : { mode: "new", proposedEpicName },
    }),
    [epicId, idea, proposedEpicName, targetMode],
  );
  const validation = validateGuidedCreateTaskIntake(intake, workspace);
  const canStart = validation.valid && stage !== "starting";

  async function submit() {
    if (!canStart) return;
    setStage("starting");
    setError(null);
    try {
      await onStart(intake);
      onCancel();
    } catch (startError) {
      setStage("failed");
      setError(startError instanceof Error ? startError.message : String(startError));
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal-card guided-create-task-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Create task"
      >
        <h2>Create task</h2>
        <p className="modal-help-text">
          Capture the rough idea and choose where it belongs. Pi will clarify the details before
          creating any task ticket.
        </p>

        <label className="modal-label" htmlFor="guided-task-idea">
          Rough idea
        </label>
        <textarea
          id="guided-task-idea"
          className="modal-textarea guided-create-task-idea"
          value={idea}
          onChange={(event) => setIdea(event.target.value)}
          placeholder="Describe the task in your own words…"
          rows={6}
          disabled={stage === "starting"}
        />

        <fieldset className="guided-create-task-fieldset">
          <legend>Target</legend>
          <label className="guided-create-task-radio">
            <input
              type="radio"
              name="guided-task-target"
              checked={targetMode === "existing"}
              onChange={() => setTargetMode("existing")}
              disabled={stage === "starting"}
            />
            Existing epic
          </label>
          <label className="guided-create-task-radio">
            <input
              type="radio"
              name="guided-task-target"
              checked={targetMode === "new"}
              onChange={() => setTargetMode("new")}
              disabled={stage === "starting"}
            />
            New epic
          </label>
        </fieldset>

        {targetMode === "existing" ? (
          <label className="modal-label">
            Epic
            <select
              className="modal-input"
              value={epicId}
              onChange={(event) => setEpicId(event.target.value)}
              disabled={!workspace || stage === "starting"}
            >
              {workspace?.epics.map((epic) => (
                <option key={epic.path} value={epic.id}>
                  {epic.id} — {epic.slug}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="modal-label">
            Proposed new epic name
            <input
              className="modal-input"
              value={proposedEpicName}
              onChange={(event) => setProposedEpicName(event.target.value)}
              placeholder="Short name or goal for the new epic"
              disabled={stage === "starting"}
            />
          </label>
        )}

        {targetMode === "new" ? (
          <p className="guided-create-task-warning">
            New epic requests start as clarification and may stop for a canonical epic-creation
            handoff.
          </p>
        ) : null}

        {validation.errors.length > 0 ? (
          <ul className="modal-error-list" role="alert">
            {validation.errors.map((validationError) => (
              <li key={validationError}>{validationError}</li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <div className="modal-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="modal-actions">
          <button className="secondary-button" onClick={onCancel} type="button">
            Cancel
          </button>
          <button
            className="secondary-button active-toggle"
            onClick={() => void submit()}
            disabled={!canStart}
            type="button"
          >
            {stage === "starting" ? "Starting…" : "Start Pi clarification"}
          </button>
        </div>
      </div>
    </div>
  );
}
