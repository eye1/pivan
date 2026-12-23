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

export const MODE_OPTIONS: Record<NewPiSessionMode, { label: string; description: string }> = {
  "epic-assistant": {
    label: "Epic assistant",
    description: "Shape an idea or run an epic. You don't need an epic to start.",
  },
  "create-task": {
    label: "Create task",
    description: "Clarify one idea with AI and create its task ticket.",
  },
  resume: {
    label: "Resume existing session",
    description: "Continue a saved session with its history.",
  },
  plain: { label: "Plain session", description: "Start with no injected prompt." },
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
      {(Object.keys(MODE_OPTIONS) as NewPiSessionMode[]).map((value) => (
        <label className="new-pi-session-mode-option" key={value}>
          <input
            type="radio"
            name="new-pi-session-mode"
            value={value}
            checked={mode === value}
            onChange={() => onChooseMode(value)}
            disabled={disabled}
          />
          <span>
            <strong>{MODE_OPTIONS[value].label}</strong>
            <small>{MODE_OPTIONS[value].description}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const NO_EPIC_ITEM = {
  key: "__no_epic__",
  label: "No epic yet",
  filterText: "no epic yet new idea",
  epic: null,
};

export function EpicAssistantFields({
  epics,
  selectedEpicId,
  starting,
  onSelectedEpicChange,
  onPickerOpenChange,
}: {
  epics: EpicSummary[];
  selectedEpicId: string | undefined;
  starting: boolean;
  onSelectedEpicChange: (epic: EpicSummary | null) => void;
  onPickerOpenChange: (open: boolean) => void;
}) {
  const items: { key: string; label: string; filterText: string; epic: EpicSummary | null }[] = [
    NO_EPIC_ITEM,
    ...epics.map((epic) => ({
      key: epic.id,
      label: formatEpicPickerLabel(epic),
      filterText: getEpicPickerFilterText(epic),
      epic,
    })),
  ];
  return (
    <FilterableSingleSelectField
      label="Epic"
      items={items}
      selectedKey={selectedEpicId ?? NO_EPIC_ITEM.key}
      getKey={(item) => item.key}
      getLabel={(item) => item.label}
      getFilterText={(item) => item.filterText}
      onChange={(item) => onSelectedEpicChange(item.epic)}
      disabled={starting}
      placeholder="Search by epic ID or slug…"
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
  onPickerOpenChange,
}: {
  epics: EpicSummary[];
  taskTypeOptions: TaskTypeOption[];
  selectedTaskTypeOption: TaskTypeOption;
  createTaskCategory: GuidedCreateTaskTemplateId;
  frictionLookbackSessions: number;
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
  onPickerOpenChange: (open: boolean) => void;
}) {
  const usesEpicTemplate = isEpicTaskTemplateId(createTaskCategory);
  const isRetrospective = createTaskCategory === GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY;
  const ideaPlaceholder = !roughIdeaOptional
    ? "Describe the task in your own words…"
    : usesEpicTemplate
      ? "Optional: add details beyond the selected epic template…"
      : "Add a focus area or constraints…";
  return (
    <div className="guided-create-task-inline-fields">
      <p className="modal-help-text">
        Choose where the task belongs. Pi will clarify the details before creating a ticket.
      </p>

      <FilterableSingleSelectField<EpicSummary>
        label="Epic"
        items={epics}
        selectedKey={createTaskEpicId}
        getKey={(epic) => epic.id}
        getLabel={formatEpicPickerLabel}
        getFilterText={getEpicPickerFilterText}
        onChange={(epic) => onCreateTaskEpicIdChange(epic.id)}
        disabled={starting || epics.length === 0}
        placeholder="Search by epic ID or slug…"
        className="guided-create-task-epic-field"
        noMatchesText="No epics match the current filter."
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
