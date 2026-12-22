import type { ClipboardEventHandler, ReactNode, RefObject } from "react";
import { isEpicTaskTemplateId } from "../domain/epicTaskTemplates";
import {
  GUIDED_CREATE_TASK_FRICTION_CATEGORY,
  GUIDED_CREATE_TASK_FRICTION_LOOKBACKS,
  GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY,
  type GuidedCreateTaskTemplateId,
} from "../model/guidedCreateTaskIntake";
import { formatRelativeTime } from "../../../lib/format";
import type { NewPiSessionMode } from "../domain/newPiSessionModes";
import type { EpicSummary } from "../../../types";
import type { PiResumeEpicFilter, PiResumeSessionSummary } from "../../../types/piRpc";
import { FilterableSingleSelectField } from "./FilterableSingleSelectField";

export const MODE_LABELS: Record<NewPiSessionMode, string> = {
  "create-task": "Create task",
  "epic-assistant": "Epic assistant",
  resume: "Resume existing session",
  plain: "Plain session",
};

export type TaskTypeOption = {
  id: GuidedCreateTaskTemplateId;
  label: string;
  description: string;
  filterText: string;
};

export const GENERAL_TASK_TYPE_OPTION: TaskTypeOption = {
  id: "general",
  label: "General task (no template)",
  description:
    "Use the standard guided task flow for any ticket that does not fit a quick template.",
  filterText: "general General task no template standard guided task flow",
};

type CreateTaskEpicPickerItem = { kind: "existing"; epic: EpicSummary } | { kind: "new" };

const CREATE_TASK_NEW_EPIC_PICKER_KEY = "__new_epic__";

function formatEpicPickerLabel(epic: EpicSummary): string {
  return `${epic.id} — ${epic.slug}`;
}

function getEpicPickerFilterText(epic: EpicSummary): string {
  return `${epic.id} ${epic.slug} ${epic.path} ${epic.statusText ?? ""}`;
}

function getCreateTaskEpicPickerKey(item: CreateTaskEpicPickerItem): string {
  return item.kind === "existing" ? item.epic.id : CREATE_TASK_NEW_EPIC_PICKER_KEY;
}

function formatCreateTaskEpicPickerLabel(item: CreateTaskEpicPickerItem): string {
  return item.kind === "existing" ? formatEpicPickerLabel(item.epic) : "New epic — clarify with AI";
}

function getCreateTaskEpicPickerFilterText(item: CreateTaskEpicPickerItem): string {
  return item.kind === "existing"
    ? getEpicPickerFilterText(item.epic)
    : "new epic clarify ai create new initiative";
}

function buildCreateTaskEpicPickerItems(epics: EpicSummary[]): CreateTaskEpicPickerItem[] {
  return [{ kind: "new" }, ...epics.map((epic) => ({ kind: "existing" as const, epic }))];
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
          value="resume"
          checked={mode === "resume"}
          onChange={() => onChooseMode("resume")}
          disabled={disabled}
        />
        <span>
          <strong>{MODE_LABELS.resume}</strong>
          <small>
            Choose a recent session or search all local sessions, then resume its saved history.
          </small>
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
  epics,
  taskTypeOptions,
  selectedTaskTypeOption,
  createTaskCategory,
  frictionLookbackSessions,
  targetMode,
  createTaskEpicId,
  createTaskIdea,
  roughIdeaOptional,
  createTaskIdeaRef,
  onCreateTaskPaste,
  imageDraft,
  starting,
  onCreateTaskCategoryChange,
  onFrictionLookbackSessionsChange,
  onCreateTaskEpicIdChange,
  onCreateTaskIdeaChange,
  onTargetModeChange,
  onPickerOpenChange,
}: {
  epics: EpicSummary[];
  taskTypeOptions: TaskTypeOption[];
  selectedTaskTypeOption: TaskTypeOption;
  createTaskCategory: GuidedCreateTaskTemplateId;
  frictionLookbackSessions: number;
  targetMode: "existing" | "new";
  createTaskEpicId: string;
  createTaskIdea: string;
  roughIdeaOptional: boolean;
  createTaskIdeaRef: RefObject<HTMLTextAreaElement | null>;
  onCreateTaskPaste?: ClipboardEventHandler<HTMLTextAreaElement>;
  imageDraft?: ReactNode;
  starting: boolean;
  onCreateTaskCategoryChange: (category: GuidedCreateTaskTemplateId) => void;
  onFrictionLookbackSessionsChange: (sessions: number) => void;
  onCreateTaskEpicIdChange: (epicId: string) => void;
  onCreateTaskIdeaChange: (idea: string) => void;
  onTargetModeChange: (mode: "existing" | "new") => void;
  onPickerOpenChange: (open: boolean) => void;
}) {
  const epicPickerItems = buildCreateTaskEpicPickerItems(epics);
  const selectedEpicPickerKey =
    targetMode === "new" ? CREATE_TASK_NEW_EPIC_PICKER_KEY : createTaskEpicId;
  const usesEpicTemplate = isEpicTaskTemplateId(createTaskCategory);
  const isRetrospective = createTaskCategory === GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY;
  const ideaPlaceholder = !roughIdeaOptional
    ? "Describe the task in your own words…"
    : usesEpicTemplate
      ? "Optional: add details beyond the selected epic template…"
      : "Add a focus area or constraints…";

  function chooseEpicTarget(item: CreateTaskEpicPickerItem) {
    if (item.kind === "new") {
      onTargetModeChange("new");
      return;
    }
    onTargetModeChange("existing");
    onCreateTaskEpicIdChange(item.epic.id);
  }
  return (
    <div className="guided-create-task-inline-fields">
      <p className="modal-help-text">
        Choose where the task belongs. Pi will clarify the details before creating a ticket.
      </p>

      <FilterableSingleSelectField<CreateTaskEpicPickerItem>
        label="Epic"
        items={epicPickerItems}
        selectedKey={selectedEpicPickerKey}
        getKey={getCreateTaskEpicPickerKey}
        getLabel={formatCreateTaskEpicPickerLabel}
        getFilterText={getCreateTaskEpicPickerFilterText}
        onChange={chooseEpicTarget}
        disabled={starting}
        placeholder="Search by epic ID, slug, or New epic…"
        className="guided-create-task-epic-field"
        emptyText="No epic targets are available."
        noMatchesText="No epic targets match the current filter."
        onOpenChange={onPickerOpenChange}
      />

      <FilterableSingleSelectField<TaskTypeOption>
        label="Task type"
        items={taskTypeOptions}
        selectedKey={taskTypeOptions.includes(selectedTaskTypeOption) ? createTaskCategory : ""}
        missingSelectionLabel={selectedTaskTypeOption.label}
        getKey={(option) => option.id}
        getLabel={(option) => option.label}
        getFilterText={(option) => option.filterText}
        getOptionClassName={(option) =>
          isEpicTaskTemplateId(option.id) ? "guided-create-epic-template-option" : undefined
        }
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

      {createTaskCategory === GUIDED_CREATE_TASK_FRICTION_CATEGORY ? (
        <label
          className="modal-label guided-create-task-friction-lookback-field"
          htmlFor="guided-task-friction-lookback"
        >
          Recent AI session lookback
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

      <div className="guided-create-task-rough-idea-field">
        <label className="modal-label" htmlFor="guided-task-idea">
          Rough idea{roughIdeaOptional ? " (optional)" : ""}
        </label>
        <textarea
          id="guided-task-idea"
          ref={createTaskIdeaRef}
          className="modal-textarea guided-create-task-idea"
          value={createTaskIdea}
          onChange={(event) => onCreateTaskIdeaChange(event.target.value)}
          onPaste={onCreateTaskPaste}
          placeholder={ideaPlaceholder}
          rows={5}
          disabled={starting}
        />
        {roughIdeaOptional ? (
          <p className="modal-help-text">
            {usesEpicTemplate
              ? "The selected epic template supplies initial guidance. Add details if useful; Pi will clarify missing information before creating the ticket. Selection is not implementation consent."
              : isRetrospective
                ? "Follow-up tickets require your agreement."
                : "Pi will start from the selected task type."}
          </p>
        ) : null}
        {imageDraft}
      </div>

      {targetMode === "new" && !isRetrospective ? (
        <p className="guided-create-task-warning">
          New epic requests start as clarification and may stop for a canonical epic-creation
          handoff.
        </p>
      ) : null}
    </div>
  );
}

export function NewPiSessionResumeFields({
  epics,
  epicFilter,
  onEpicFilterChange,
  onPickerOpenChange,
  resumeSessions,
  openSessionPaths,
  selectedResumeSessionPath,
  resumeFilter,
  resumeLoading,
  resumeError,
  resumeRequiredError,
  starting,
  onResumeFilterChange,
  onRetry,
  offset = 0,
  hasMore = false,
  hasPrevious = false,
  onLoadMore,
  onPrevious,
  onSelectedResumeSessionPathChange,
}: {
  epics: EpicSummary[];
  epicFilter: PiResumeEpicFilter;
  onEpicFilterChange: (filter: PiResumeEpicFilter) => void;
  onPickerOpenChange: (open: boolean) => void;
  offset?: number;
  hasMore?: boolean;
  hasPrevious?: boolean;
  onLoadMore?: () => void;
  onPrevious?: () => void;
  resumeSessions: PiResumeSessionSummary[];
  openSessionPaths: ReadonlySet<string>;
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
  const scopeLabel =
    epicFilter.kind === "epic" ? `${epicFilter.epicId} sessions` : "all local sessions";
  const items: { key: string; label: string; filterText: string; filter: PiResumeEpicFilter }[] = [
    {
      key: "all",
      label: "All",
      filterText: "all local sessions",
      filter: { kind: "all" },
    },
    ...epics.map((epic) => ({
      key: `epic:${epic.id}`,
      label: formatEpicPickerLabel(epic),
      filterText: getEpicPickerFilterText(epic),
      filter: { kind: "epic" as const, epicId: epic.id },
    })),
  ];
  return (
    <div className="new-pi-session-resume-fields">
      <p className="modal-help-text">
        Select the historical AI session to resume. The app starts directly in the selected session
        file and restores its saved state.
      </p>
      <FilterableSingleSelectField
        label="Epic"
        items={items}
        selectedKey={epicFilter.kind === "epic" ? `epic:${epicFilter.epicId}` : epicFilter.kind}
        getKey={(item) => item.key}
        getLabel={(item) => item.label}
        getFilterText={(item) => item.filterText}
        onChange={(item) => onEpicFilterChange(item.filter)}
        disabled={starting}
        placeholder="Search by epic ID, slug or All…"
        noMatchesText="No epic filters match the current search."
        onOpenChange={onPickerOpenChange}
      />
      <div className="new-pi-session-resume-toolbar">
        <label className="modal-label" htmlFor="new-pi-session-resume-filter">
          Search {scopeLabel}
          <input
            id="new-pi-session-resume-filter"
            className="modal-input"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={resumeFilter}
            onChange={(event) => onResumeFilterChange(event.target.value)}
            placeholder="Label, path, session ID or run ID…"
            disabled={starting}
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
          {epicFilter.kind === "all"
            ? resumeFilter.trim()
              ? "Searching all local AI sessions…"
              : "Loading recent AI sessions…"
            : resumeFilter.trim()
              ? `Searching ${scopeLabel}…`
              : `Loading ${scopeLabel}…`}
        </p>
      ) : null}
      {resumeError ? (
        <p className="modal-error" role="alert">
          {epicFilter.kind === "all"
            ? resumeFilter.trim()
              ? "Could not search local AI sessions"
              : "Could not load recent AI sessions"
            : resumeFilter.trim()
              ? `Could not search ${scopeLabel}`
              : `Could not load ${scopeLabel}`}
          : {resumeError}
        </p>
      ) : null}
      {!resumeLoading && !resumeError && resumeSessions.length === 0 ? (
        <p className="modal-help-text">
          {epicFilter.kind === "all"
            ? resumeFilter.trim()
              ? "No local sessions match the current search."
              : "No recent AI sessions are available to resume."
            : resumeFilter.trim()
              ? `No ${scopeLabel} match the current search.`
              : `No ${scopeLabel} are available to resume.`}
        </p>
      ) : null}
      {resumeSessions.length > 0 ? (
        <div
          className="new-pi-session-resume-list"
          role="radiogroup"
          aria-label={
            epicFilter.kind === "all"
              ? resumeFilter.trim()
                ? "Matching local AI sessions"
                : "Recent AI sessions"
              : `${resumeFilter.trim() ? "Matching" : "Recent"} ${scopeLabel}`
          }
        >
          {resumeSessions.map((session, index) => (
            <label
              key={session.path}
              className={`new-pi-session-resume-option${session.path === selectedResumeSessionPath ? " selected" : ""}${openSessionPaths.has(session.path) ? " already-open" : ""}`}
            >
              <input
                type="radio"
                name="new-pi-session-resume-session"
                value={session.path}
                checked={session.path === selectedResumeSessionPath}
                onChange={() => onSelectedResumeSessionPathChange(session.path)}
                disabled={starting || resumeLoading || openSessionPaths.has(session.path)}
                aria-describedby={
                  openSessionPaths.has(session.path) ? `resume-open-reason-${index}` : undefined
                }
              />
              <span>
                <strong>{session.label}</strong>
                {openSessionPaths.has(session.path) ? (
                  <small
                    className="new-pi-session-resume-reason"
                    id={`resume-open-reason-${index}`}
                  >
                    Already open
                  </small>
                ) : null}
                <small>{formatRelativeTime(session.timestamp)}</small>
                <small title={session.path}>{session.path}</small>
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {resumeSessions.length > 0 ? (
        <div className="new-pi-session-resume-toolbar new-pi-session-resume-pagination">
          <p className="modal-help-text" role="status">
            {offset + 1}–{offset + resumeSessions.length}
            {hasMore ? " · More available" : " · End of results"}
          </p>
          {hasPrevious ? (
            <button
              type="button"
              className="secondary-button"
              disabled={starting || resumeLoading}
              onClick={onPrevious}
            >
              Previous
            </button>
          ) : null}
          {hasMore ? (
            <button
              type="button"
              className="secondary-button"
              disabled={starting || resumeLoading}
              onClick={onLoadMore}
            >
              Load more
            </button>
          ) : null}
        </div>
      ) : null}
      {resumeRequiredError ? <p className="modal-help-text">{resumeRequiredError}</p> : null}
    </div>
  );
}
