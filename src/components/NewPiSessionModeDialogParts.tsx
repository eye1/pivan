import type { RefObject } from "react";
import type { GuidedCreateTaskTemplateId } from "../lib/guidedTaskCreation";
import { GUIDED_CREATE_TASK_FRICTION_LOOKBACKS } from "../lib/guidedTaskCreation";
import { formatRelativeTime } from "../lib/format";
import type { NewPiSessionMode } from "../lib/newPiSessionModes";
import type { EpicSummary, WorkspaceSummary } from "../types";
import type { PiResumeSessionSummary } from "../types/piRpc";
import { FilterableSingleSelectField } from "./FilterableSingleSelectField";

export const MODE_LABELS: Record<NewPiSessionMode, string> = {
  plain: "Plain session",
  resume: "Resume existing session",
  "epic-assistant": "Epic assistant",
  "create-task": "Create task",
};

export type TaskTypeOption = {
  id: GuidedCreateTaskTemplateId;
  label: string;
  description: string;
  filterText: string;
};

function formatEpicPickerLabel(epic: EpicSummary): string {
  return `${epic.id} — ${epic.slug}`;
}

function getEpicPickerFilterText(epic: EpicSummary): string {
  return `${epic.id} ${epic.slug} ${epic.path} ${epic.statusText ?? ""}`;
}

export function NewPiSessionModeOptions({
  mode,
  disabled,
  onChooseMode,
}: {
  mode: NewPiSessionMode;
  disabled: boolean;
  onChooseMode: (mode: NewPiSessionMode) => void;
}) {
  return (
    <fieldset className="new-pi-session-mode-fieldset">
      <legend>Session mode</legend>
      <label className="new-pi-session-mode-option">
        <input
          type="radio"
          name="new-pi-session-mode"
          value="create-task"
          checked={mode === "create-task"}
          onChange={() => onChooseMode("create-task")}
          disabled={disabled}
        />
        <span>
          <strong>{MODE_LABELS["create-task"]}</strong>
          <small>
            Capture the current guided task intake, then start Pi clarification in the same Create
            task session path.
          </small>
        </span>
      </label>
      <label className="new-pi-session-mode-option">
        <input
          type="radio"
          name="new-pi-session-mode"
          value="resume"
          checked={mode === "resume"}
          onChange={() => onChooseMode("resume")}
          disabled={disabled}
        />
        <span>
          <strong>{MODE_LABELS.resume}</strong>
          <small>
            Choose a recent session here, then start clean and resume the selected history.
          </small>
        </span>
      </label>
      <label className="new-pi-session-mode-option">
        <input
          type="radio"
          name="new-pi-session-mode"
          value="epic-assistant"
          checked={mode === "epic-assistant"}
          onChange={() => onChooseMode("epic-assistant")}
          disabled={disabled}
        />
        <span>
          <strong>{MODE_LABELS["epic-assistant"]}</strong>
          <small>Start a named long-lived assistant focused on one existing epic.</small>
        </span>
      </label>
      <label className="new-pi-session-mode-option">
        <input
          type="radio"
          name="new-pi-session-mode"
          value="plain"
          checked={mode === "plain"}
          onChange={() => onChooseMode("plain")}
          disabled={disabled}
        />
        <span>
          <strong>{MODE_LABELS.plain}</strong>
          <small>Start a normal manual Pi tab with no injected prompt.</small>
        </span>
      </label>
    </fieldset>
  );
}

export function EpicAssistantFields({
  epics,
  selectedEpicId,
  starting,
  onSelectedEpicIdChange,
  onPickerOpenChange,
}: {
  epics: EpicSummary[];
  selectedEpicId: string;
  starting: boolean;
  onSelectedEpicIdChange: (epicId: string) => void;
  onPickerOpenChange: (open: boolean) => void;
}) {
  return (
    <FilterableSingleSelectField<EpicSummary>
      label="Epic"
      items={epics}
      selectedKey={selectedEpicId}
      getKey={(epic) => epic.id}
      getLabel={formatEpicPickerLabel}
      getFilterText={getEpicPickerFilterText}
      onChange={(epic) => onSelectedEpicIdChange(epic.id)}
      disabled={starting || epics.length === 0}
      placeholder="Search by epic ID or slug…"
      emptyText="No epics are available."
      noMatchesText="No epics match the current filter."
      onOpenChange={onPickerOpenChange}
    />
  );
}

export function NewPiSessionCreateTaskFields({
  workspace,
  epics,
  taskTypeOptions,
  selectedTaskTypeOption,
  createTaskCategory,
  frictionLookbackSessions,
  targetMode,
  createTaskEpicId,
  proposedEpicName,
  createTaskIdea,
  createTaskIdeaRef,
  starting,
  onCreateTaskCategoryChange,
  onFrictionLookbackSessionsChange,
  onCreateTaskEpicIdChange,
  onCreateTaskIdeaChange,
  onTargetModeChange,
  onProposedEpicNameChange,
  onPickerOpenChange,
}: {
  workspace: WorkspaceSummary | null;
  epics: EpicSummary[];
  taskTypeOptions: TaskTypeOption[];
  selectedTaskTypeOption: TaskTypeOption;
  createTaskCategory: GuidedCreateTaskTemplateId;
  frictionLookbackSessions: number;
  targetMode: "existing" | "new";
  createTaskEpicId: string;
  proposedEpicName: string;
  createTaskIdea: string;
  createTaskIdeaRef: RefObject<HTMLTextAreaElement | null>;
  starting: boolean;
  onCreateTaskCategoryChange: (category: GuidedCreateTaskTemplateId) => void;
  onFrictionLookbackSessionsChange: (sessions: number) => void;
  onCreateTaskEpicIdChange: (epicId: string) => void;
  onCreateTaskIdeaChange: (idea: string) => void;
  onTargetModeChange: (mode: "existing" | "new") => void;
  onProposedEpicNameChange: (name: string) => void;
  onPickerOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="guided-create-task-inline-fields">
      <p className="modal-help-text">
        Capture the rough idea and choose where it belongs. Pi will clarify the details before
        creating any task ticket.
      </p>

      <FilterableSingleSelectField<TaskTypeOption>
        label="Task type"
        items={taskTypeOptions}
        selectedKey={createTaskCategory}
        getKey={(option) => option.id}
        getLabel={(option) => option.label}
        getFilterText={(option) => option.filterText}
        onChange={(option) => onCreateTaskCategoryChange(option.id)}
        disabled={starting}
        placeholder="Search by task type or ID…"
        className="guided-create-task-type-field"
        noMatchesText="No task types match the current filter."
        onOpenChange={onPickerOpenChange}
      />
      <p className="modal-help-text guided-create-task-category-help">
        {selectedTaskTypeOption.description}
      </p>

      {createTaskCategory === "friction-scan" ? (
        <label
          className="modal-label guided-create-task-friction-lookback-field"
          htmlFor="guided-task-friction-lookback"
        >
          Recent Pi session lookback
          <select
            id="guided-task-friction-lookback"
            className="modal-input"
            value={frictionLookbackSessions}
            onChange={(event) => onFrictionLookbackSessionsChange(Number(event.target.value))}
            disabled={starting}
          >
            {GUIDED_CREATE_TASK_FRICTION_LOOKBACKS.map((lookback) => (
              <option key={lookback} value={lookback}>
                Last {lookback} sessions
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {targetMode === "existing" ? (
        <FilterableSingleSelectField<EpicSummary>
          label="Epic"
          items={epics}
          selectedKey={createTaskEpicId}
          getKey={(epic) => epic.id}
          getLabel={formatEpicPickerLabel}
          getFilterText={getEpicPickerFilterText}
          onChange={(epic) => onCreateTaskEpicIdChange(epic.id)}
          disabled={!workspace || starting || epics.length === 0}
          placeholder="Search by epic ID or slug…"
          className="guided-create-task-epic-field"
          emptyText="No epics are available."
          noMatchesText="No epics match the current filter."
          onOpenChange={onPickerOpenChange}
        />
      ) : null}

      <div className="guided-create-task-rough-idea-field">
        <label className="modal-label" htmlFor="guided-task-idea">
          Rough idea
        </label>
        <textarea
          id="guided-task-idea"
          ref={createTaskIdeaRef}
          className="modal-textarea guided-create-task-idea"
          value={createTaskIdea}
          onChange={(event) => onCreateTaskIdeaChange(event.target.value)}
          placeholder="Describe the task in your own words…"
          rows={5}
          disabled={starting}
        />
      </div>

      <fieldset className="guided-create-task-fieldset">
        <legend>Target</legend>
        <label className="guided-create-task-radio">
          <input
            type="radio"
            name="guided-task-target"
            checked={targetMode === "existing"}
            onChange={() => onTargetModeChange("existing")}
            disabled={starting}
          />
          Existing epic
        </label>
        <label className="guided-create-task-radio">
          <input
            type="radio"
            name="guided-task-target"
            checked={targetMode === "new"}
            onChange={() => onTargetModeChange("new")}
            disabled={starting}
          />
          New epic
        </label>
      </fieldset>

      {targetMode === "new" ? (
        <label className="modal-label guided-create-task-new-epic-field">
          Proposed new epic name
          <input
            className="modal-input"
            value={proposedEpicName}
            onChange={(event) => onProposedEpicNameChange(event.target.value)}
            placeholder="Short name or goal for the new epic"
            disabled={starting}
          />
        </label>
      ) : null}

      {targetMode === "new" ? (
        <p className="guided-create-task-warning">
          New epic requests start as clarification and may stop for a canonical epic-creation
          handoff.
        </p>
      ) : null}
    </div>
  );
}

export function NewPiSessionResumeFields({
  resumeSessions,
  filteredResumeSessions,
  selectedResumeSessionPath,
  resumeFilter,
  resumeLoading,
  resumeError,
  resumeRequiredError,
  starting,
  onResumeFilterChange,
  onRetry,
  onSelectedResumeSessionPathChange,
}: {
  resumeSessions: PiResumeSessionSummary[];
  filteredResumeSessions: PiResumeSessionSummary[];
  selectedResumeSessionPath: string;
  resumeFilter: string;
  resumeLoading: boolean;
  resumeError: string | null;
  resumeRequiredError: string | null;
  starting: boolean;
  onResumeFilterChange: (filter: string) => void;
  onRetry: () => void;
  onSelectedResumeSessionPathChange: (path: string) => void;
}) {
  return (
    <div className="new-pi-session-resume-fields">
      <p className="modal-help-text">
        Select the historical Pi session to resume. The app starts one clean Pi session and switches
        it directly to the selected path.
      </p>
      <div className="new-pi-session-resume-toolbar">
        <label className="modal-label" htmlFor="new-pi-session-resume-filter">
          Filter sessions
          <input
            id="new-pi-session-resume-filter"
            className="modal-input"
            value={resumeFilter}
            onChange={(event) => onResumeFilterChange(event.target.value)}
            placeholder="Search by label or path…"
            disabled={starting || resumeLoading || Boolean(resumeError)}
          />
        </label>
        <button
          type="button"
          className="secondary-button"
          onClick={onRetry}
          disabled={starting || resumeLoading}
        >
          Retry
        </button>
      </div>

      {resumeLoading ? (
        <p className="modal-help-text" role="status">
          Loading recent Pi sessions…
        </p>
      ) : null}
      {resumeError ? (
        <p className="modal-error" role="alert">
          Could not load recent Pi sessions: {resumeError}
        </p>
      ) : null}
      {!resumeLoading && !resumeError && resumeSessions.length === 0 ? (
        <p className="modal-help-text">No recent Pi sessions are available to resume.</p>
      ) : null}
      {!resumeLoading && !resumeError && resumeSessions.length > 0 ? (
        filteredResumeSessions.length > 0 ? (
          <div
            className="new-pi-session-resume-list"
            role="radiogroup"
            aria-label="Recent Pi sessions"
          >
            {filteredResumeSessions.map((session) => (
              <label
                key={session.path}
                className={
                  session.path === selectedResumeSessionPath
                    ? "new-pi-session-resume-option selected"
                    : "new-pi-session-resume-option"
                }
              >
                <input
                  type="radio"
                  name="new-pi-session-resume-session"
                  value={session.path}
                  checked={session.path === selectedResumeSessionPath}
                  onChange={() => onSelectedResumeSessionPathChange(session.path)}
                  disabled={starting}
                />
                <span>
                  <strong>{session.label}</strong>
                  <small>{formatRelativeTime(session.timestamp)}</small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="modal-help-text">No sessions match the current filter.</p>
        )
      ) : null}
      {resumeRequiredError ? <p className="modal-help-text">{resumeRequiredError}</p> : null}
    </div>
  );
}
