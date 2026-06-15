import { useMemo, useState } from "react";
import type { GuidedCreateTaskIntake } from "../lib/guidedTaskCreation";
import {
  guidedCreateTaskContract,
  validateGuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";

type GuidedCreateTaskStage = "draft" | "starting" | "awaiting-answers" | "failed";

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
  const [confirmed, setConfirmed] = useState(false);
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
  const canStart = validation.valid && confirmed && stage !== "starting";
  const selectedEpic = workspace?.epics.find((epic) => epic.id === epicId) ?? null;

  async function submit() {
    if (!canStart) return;
    setStage("starting");
    setError(null);
    try {
      await onStart(intake);
      setStage("awaiting-answers");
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
          Capture the rough idea, choose where it belongs, then start a dedicated Pi clarification
          session. The ticket is created only after the session gathers and confirms the contract.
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
          disabled={stage === "starting" || stage === "awaiting-answers"}
        />

        <fieldset className="guided-create-task-fieldset">
          <legend>Target</legend>
          <label className="guided-create-task-radio">
            <input
              type="radio"
              name="guided-task-target"
              checked={targetMode === "existing"}
              onChange={() => setTargetMode("existing")}
              disabled={stage === "starting" || stage === "awaiting-answers"}
            />
            Existing epic
          </label>
          <label className="guided-create-task-radio">
            <input
              type="radio"
              name="guided-task-target"
              checked={targetMode === "new"}
              onChange={() => setTargetMode("new")}
              disabled={stage === "starting" || stage === "awaiting-answers"}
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
              disabled={!workspace || stage === "starting" || stage === "awaiting-answers"}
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
              disabled={stage === "starting" || stage === "awaiting-answers"}
            />
          </label>
        )}

        <section className="guided-create-task-contract" aria-label="Task creation contract">
          <div className="guided-create-task-contract-header">
            <strong>Pre-session contract</strong>
            <span className={`guided-create-task-state ${stage}`}>{stageLabel(stage)}</span>
          </div>
          <p>Pi must gather or explicitly mark unavailable these fields before creating a task:</p>
          <ul>
            {guidedCreateTaskContract().map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {targetMode === "new" ? (
            <p className="guided-create-task-warning">
              New epic flow is a clarification handoff unless a canonical epic-creation workflow is
              available and confirmed in the Pi session.
            </p>
          ) : selectedEpic ? (
            <p className="guided-create-task-context">
              Selected epic has {selectedEpic.tasks.length} task
              {selectedEpic.tasks.length === 1 ? "" : "s"}; Pi will read its docs/index and check
              for overlap.
            </p>
          ) : null}
        </section>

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
        {stage === "awaiting-answers" ? (
          <div className="modal-success" role="status">
            Pi clarification session started. Answer questions in the Pi panel; final confirmation
            and ticket creation happen there.
          </div>
        ) : null}

        <label className="guided-create-task-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            disabled={stage === "starting" || stage === "awaiting-answers"}
          />
          Start a Pi clarification session with this intake contract.
        </label>

        <div className="modal-actions">
          <button className="secondary-button" onClick={onCancel} type="button">
            {stage === "awaiting-answers" ? "Close" : "Cancel"}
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

function stageLabel(stage: GuidedCreateTaskStage): string {
  switch (stage) {
    case "draft":
      return "Draft";
    case "starting":
      return "Starting Pi";
    case "awaiting-answers":
      return "Awaiting answers in Pi";
    case "failed":
      return "Failed";
  }
}
