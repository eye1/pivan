import { useMemo, useRef, useState } from "react";
import type { GuidedCreateTaskIntake, GuidedCreateTaskTemplateId } from "../lib/guidedTaskCreation";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  GUIDED_CREATE_TASK_FRICTION_LOOKBACKS,
  validateGuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
  type PiSessionOverrides,
} from "./PiSessionOverridesFieldset";

type GuidedCreateTaskStage = "draft" | "starting" | "failed";

export function GuidedCreateTaskModal({
  workspace,
  onCancel,
  onStart,
}: {
  workspace: WorkspaceSummary | null;
  onCancel: () => void;
  onStart: (intake: GuidedCreateTaskIntake, sessionOverrides?: PiSessionOverrides) => Promise<void>;
}) {
  const [idea, setIdea] = useState("");
  const [category, setCategory] = useState<GuidedCreateTaskTemplateId>("general");
  const [frictionLookbackSessions, setFrictionLookbackSessions] = useState<number>(10);
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [epicId, setEpicId] = useState("");
  const [proposedEpicName, setProposedEpicName] = useState("");
  const [stage, setStage] = useState<GuidedCreateTaskStage>("draft");
  const [error, setError] = useState<string | null>(null);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);

  const intake: GuidedCreateTaskIntake = useMemo(
    () => ({
      idea,
      category,
      frictionLookbackSessions: category === "friction-scan" ? frictionLookbackSessions : undefined,
      target:
        targetMode === "existing"
          ? { mode: "existing", epicId }
          : { mode: "new", proposedEpicName },
    }),
    [category, epicId, frictionLookbackSessions, idea, proposedEpicName, targetMode],
  );
  const validation = validateGuidedCreateTaskIntake(intake, workspace);
  const canStart = validation.valid && stage !== "starting";

  useModalEscapeClose(onCancel);

  async function submit() {
    if (!canStart) return;
    setStage("starting");
    setError(null);
    try {
      await onStart(intake, overridesRef.current?.buildOverrides());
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

        <label className="modal-label" htmlFor="guided-task-category">
          Task type
          <select
            id="guided-task-category"
            className="modal-input"
            value={category}
            onChange={(event) => setCategory(event.target.value as GuidedCreateTaskTemplateId)}
            disabled={stage === "starting"}
          >
            <option value="general">General task (no template)</option>
            {GUIDED_CREATE_TASK_CATEGORIES.map((quickCategory) => (
              <option key={quickCategory.id} value={quickCategory.id}>
                {quickCategory.label}
              </option>
            ))}
          </select>
        </label>
        <p className="modal-help-text guided-create-task-category-help">
          {category === "general"
            ? "Use the standard guided task flow for any ticket that does not fit a quick template."
            : (GUIDED_CREATE_TASK_CATEGORIES.find((quickCategory) => quickCategory.id === category)
                ?.description ?? "")}
        </p>

        {category === "friction-scan" ? (
          <label className="modal-label" htmlFor="guided-task-friction-lookback">
            Recent Pi session lookback
            <select
              id="guided-task-friction-lookback"
              className="modal-input"
              value={frictionLookbackSessions}
              onChange={(event) => setFrictionLookbackSessions(Number(event.target.value))}
              disabled={stage === "starting"}
            >
              {GUIDED_CREATE_TASK_FRICTION_LOOKBACKS.map((lookback) => (
                <option key={lookback} value={lookback}>
                  Last {lookback} sessions
                </option>
              ))}
            </select>
          </label>
        ) : null}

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
              <option value="">Choose an epic…</option>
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

        <PiSessionOverridesFieldset
          ref={overridesRef}
          disabled={stage === "starting"}
          legend="Optional Pi session overrides"
          modelPickerTitle="Choose Create task model"
          thinkingPickerTitle="Choose Create task thinking"
          className="guided-create-task-overrides"
        />
        <p className="modal-help-text guided-create-task-overrides-help">
          Overrides apply only to this clarification session, not the eventual task ticket.
        </p>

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
            {stage === "starting" ? "Starting…" : "Proceed"}
          </button>
        </div>
      </div>
    </div>
  );
}
