import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GuidedCreateTaskIntake, GuidedCreateTaskTemplateId } from "../lib/guidedTaskCreation";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  GUIDED_CREATE_TASK_FRICTION_LOOKBACKS,
  validateGuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import type { NewPiSessionMode } from "../lib/newPiSessionModes";
import { formatRelativeTime } from "../lib/format";
import { piRpcListSessionsSnapshot } from "../services/piRpc";
import type { EpicSummary, WorkspaceSummary } from "../types";
import type { PiResumeSessionSummary } from "../types/piRpc";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverrides,
  type PiSessionOverridesFieldsetHandle,
} from "./PiSessionOverridesFieldset";
import { FilterableSingleSelectField } from "./FilterableSingleSelectField";

export type NewPiSessionModeDialogStart = {
  mode: NewPiSessionMode;
  overrides?: PiSessionOverrides;
  epic?: EpicSummary;
  guidedCreateTaskIntake?: GuidedCreateTaskIntake;
  resumeSession?: PiResumeSessionSummary;
};

const MODE_LABELS: Record<NewPiSessionMode, string> = {
  plain: "Plain session",
  resume: "Resume existing session",
  "epic-assistant": "Epic assistant",
  "create-task": "Create task",
};

type TaskTypeOption = {
  id: GuidedCreateTaskTemplateId;
  label: string;
  description: string;
  filterText: string;
};

const GENERAL_TASK_TYPE_OPTION: TaskTypeOption = {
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

export function NewPiSessionModeDialog({
  workspace,
  selectedEpicId,
  onCancel,
  onStart,
}: {
  workspace: WorkspaceSummary | null;
  selectedEpicId?: string | null;
  onCancel: () => void;
  onStart: (request: NewPiSessionModeDialogStart) => void | Promise<void>;
}) {
  const epics = useMemo(() => workspace?.epics ?? [], [workspace?.epics]);
  const initialEpicId = useMemo(
    () =>
      selectedEpicId && epics.some((epic) => epic.id === selectedEpicId) ? selectedEpicId : "",
    [epics, selectedEpicId],
  );
  const [mode, setMode] = useState<NewPiSessionMode>("create-task");
  const [assistantEpicId, setAssistantEpicId] = useState(initialEpicId);
  const [createTaskIdea, setCreateTaskIdea] = useState("");
  const [createTaskCategory, setCreateTaskCategory] =
    useState<GuidedCreateTaskTemplateId>("general");
  const [frictionLookbackSessions, setFrictionLookbackSessions] = useState<number>(10);
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [createTaskEpicId, setCreateTaskEpicId] = useState("");
  const [proposedEpicName, setProposedEpicName] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<PiResumeSessionSummary[]>([]);
  const [selectedResumeSessionPath, setSelectedResumeSessionPath] = useState("");
  const [resumeFilter, setResumeFilter] = useState("");
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeLoadAttempt, setResumeLoadAttempt] = useState(0);
  const [filterablePickerOpen, setFilterablePickerOpen] = useState(false);
  const createTaskIdeaRef = useRef<HTMLTextAreaElement>(null);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const handleFilterablePickerOpenChange = useCallback((open: boolean) => {
    setFilterablePickerOpen(open);
  }, []);

  useModalEscapeClose(onCancel, !filterablePickerOpen);

  const taskTypeOptions = useMemo<TaskTypeOption[]>(
    () => [
      GENERAL_TASK_TYPE_OPTION,
      ...GUIDED_CREATE_TASK_CATEGORIES.map((category) => ({
        id: category.id,
        label: category.label,
        description: category.description,
        filterText: `${category.id} ${category.label} ${category.description}`,
      })),
    ],
    [],
  );
  const selectedTaskTypeOption =
    taskTypeOptions.find((option) => option.id === createTaskCategory) ?? GENERAL_TASK_TYPE_OPTION;
  const selectedEpic = epics.find((epic) => epic.id === assistantEpicId) ?? null;
  const epicRequiredError =
    mode === "epic-assistant" && !selectedEpic
      ? "Choose an existing epic to start an epic assistant."
      : null;
  const createTaskIntake: GuidedCreateTaskIntake = useMemo(
    () => ({
      idea: createTaskIdea,
      category: createTaskCategory,
      frictionLookbackSessions:
        createTaskCategory === "friction-scan" ? frictionLookbackSessions : undefined,
      target:
        targetMode === "existing"
          ? { mode: "existing", epicId: createTaskEpicId }
          : { mode: "new", proposedEpicName },
    }),
    [
      createTaskCategory,
      createTaskEpicId,
      createTaskIdea,
      frictionLookbackSessions,
      proposedEpicName,
      targetMode,
    ],
  );
  const createTaskValidation = validateGuidedCreateTaskIntake(createTaskIntake, workspace);
  const modeValidationErrors =
    mode === "create-task" && !createTaskValidation.valid ? createTaskValidation.errors : [];
  const selectedResumeSession = useMemo(
    () => resumeSessions.find((session) => session.path === selectedResumeSessionPath) ?? null,
    [resumeSessions, selectedResumeSessionPath],
  );
  const filteredResumeSessions = useMemo(() => {
    const query = resumeFilter.trim().toLowerCase();
    if (!query) return resumeSessions;
    return resumeSessions.filter(
      (session) =>
        session.label.toLowerCase().includes(query) || session.path.toLowerCase().includes(query),
    );
  }, [resumeFilter, resumeSessions]);
  const resumeRequiredError =
    mode === "resume" && !resumeLoading && !selectedResumeSession
      ? "Choose a session to resume."
      : null;
  const canStart =
    !starting &&
    !epicRequiredError &&
    modeValidationErrors.length === 0 &&
    !(mode === "resume" && (resumeLoading || !selectedResumeSession));

  const resizeCreateTaskIdea = useCallback(() => {
    const textarea = createTaskIdeaRef.current;
    if (!textarea) return;

    textarea.style.height = "auto";
    const maxHeightValue =
      typeof window === "undefined" ? "" : window.getComputedStyle(textarea).maxHeight;
    const maxHeight = Number.parseFloat(maxHeightValue);
    const hasBoundedMaxHeight = Number.isFinite(maxHeight) && maxHeight > 0;
    const nextHeight = hasBoundedMaxHeight
      ? Math.min(textarea.scrollHeight, maxHeight)
      : textarea.scrollHeight;

    if (nextHeight > 0) {
      textarea.style.height = `${nextHeight}px`;
    }
    textarea.style.overflowY =
      hasBoundedMaxHeight && textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }, []);

  useLayoutEffect(() => {
    if (mode === "create-task") resizeCreateTaskIdea();
  }, [createTaskIdea, mode, resizeCreateTaskIdea]);

  useEffect(() => {
    if (mode !== "create-task") return;

    window.addEventListener("resize", resizeCreateTaskIdea);
    return () => window.removeEventListener("resize", resizeCreateTaskIdea);
  }, [mode, resizeCreateTaskIdea]);

  useEffect(() => {
    if (mode !== "resume") return;
    let cancelled = false;

    async function loadResumeSessions() {
      setResumeLoading(true);
      setResumeError(null);
      try {
        const result = await piRpcListSessionsSnapshot();
        if (cancelled) return;
        setResumeSessions(result.sessions ?? []);
        setSelectedResumeSessionPath((currentPath) =>
          currentPath && result.sessions?.some((session) => session.path === currentPath)
            ? currentPath
            : "",
        );
      } catch (error: unknown) {
        if (cancelled) return;
        setResumeSessions([]);
        setSelectedResumeSessionPath("");
        setResumeError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!cancelled) setResumeLoading(false);
      }
    }

    void loadResumeSessions();
    return () => {
      cancelled = true;
    };
  }, [mode, resumeLoadAttempt]);

  function chooseMode(nextMode: NewPiSessionMode) {
    setMode(nextMode);
    setStartError(null);
  }

  async function handleSubmit() {
    if (mode === "resume" && !selectedResumeSession) {
      setStartError("Choose a session to resume.");
      return;
    }
    if (!canStart) return;
    setStarting(true);
    setStartError(null);
    try {
      await onStart({
        mode,
        overrides: overridesRef.current?.buildOverrides(),
        epic: mode === "epic-assistant" ? (selectedEpic ?? undefined) : undefined,
        guidedCreateTaskIntake: mode === "create-task" ? createTaskIntake : undefined,
        resumeSession: mode === "resume" ? (selectedResumeSession ?? undefined) : undefined,
      });
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
      setStarting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className={`modal-card new-pi-session-mode-dialog new-pi-session-mode-dialog--${mode}`}
        data-mode={mode}
        role="dialog"
        aria-modal="true"
        aria-label="New AI Session"
      >
        <h2>New AI Session</h2>
        <p className="modal-help-text">
          Choose how this manual Pi session should start. Optional model and thinking overrides
          apply to every mode before any resume picker or initial prompt.
        </p>

        <fieldset className="new-pi-session-mode-fieldset">
          <legend>Session mode</legend>
          <label className="new-pi-session-mode-option">
            <input
              type="radio"
              name="new-pi-session-mode"
              value="create-task"
              checked={mode === "create-task"}
              onChange={() => chooseMode("create-task")}
              disabled={starting}
            />
            <span>
              <strong>{MODE_LABELS["create-task"]}</strong>
              <small>
                Capture the current guided task intake, then start Pi clarification in the same
                Create task session path.
              </small>
            </span>
          </label>
          <label className="new-pi-session-mode-option">
            <input
              type="radio"
              name="new-pi-session-mode"
              value="resume"
              checked={mode === "resume"}
              onChange={() => chooseMode("resume")}
              disabled={starting}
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
              onChange={() => chooseMode("epic-assistant")}
              disabled={starting}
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
              onChange={() => chooseMode("plain")}
              disabled={starting}
            />
            <span>
              <strong>{MODE_LABELS.plain}</strong>
              <small>Start a normal manual Pi tab with no injected prompt.</small>
            </span>
          </label>
        </fieldset>

        {mode === "epic-assistant" ? (
          <FilterableSingleSelectField<EpicSummary>
            label="Epic"
            items={epics}
            selectedKey={assistantEpicId}
            getKey={(epic) => epic.id}
            getLabel={formatEpicPickerLabel}
            getFilterText={getEpicPickerFilterText}
            onChange={(epic) => setAssistantEpicId(epic.id)}
            disabled={starting || epics.length === 0}
            placeholder="Search by epic ID or slug…"
            emptyText="No epics are available."
            noMatchesText="No epics match the current filter."
            onOpenChange={handleFilterablePickerOpenChange}
          />
        ) : null}

        {mode === "create-task" ? (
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
              onChange={(option) => setCreateTaskCategory(option.id)}
              disabled={starting}
              placeholder="Search by task type or ID…"
              className="guided-create-task-type-field"
              noMatchesText="No task types match the current filter."
              onOpenChange={handleFilterablePickerOpenChange}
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
                  onChange={(event) => setFrictionLookbackSessions(Number(event.target.value))}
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
                onChange={(epic) => setCreateTaskEpicId(epic.id)}
                disabled={!workspace || starting || epics.length === 0}
                placeholder="Search by epic ID or slug…"
                className="guided-create-task-epic-field"
                emptyText="No epics are available."
                noMatchesText="No epics match the current filter."
                onOpenChange={handleFilterablePickerOpenChange}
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
                onChange={(event) => setCreateTaskIdea(event.target.value)}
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
                  onChange={() => setTargetMode("existing")}
                  disabled={starting}
                />
                Existing epic
              </label>
              <label className="guided-create-task-radio">
                <input
                  type="radio"
                  name="guided-task-target"
                  checked={targetMode === "new"}
                  onChange={() => setTargetMode("new")}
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
                  onChange={(event) => setProposedEpicName(event.target.value)}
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
        ) : null}

        {mode === "resume" ? (
          <div className="new-pi-session-resume-fields">
            <p className="modal-help-text">
              Select the historical Pi session to resume. The app starts one clean Pi session and
              switches it directly to the selected path.
            </p>
            <div className="new-pi-session-resume-toolbar">
              <label className="modal-label" htmlFor="new-pi-session-resume-filter">
                Filter sessions
                <input
                  id="new-pi-session-resume-filter"
                  className="modal-input"
                  value={resumeFilter}
                  onChange={(event) => setResumeFilter(event.target.value)}
                  placeholder="Search by label or path…"
                  disabled={starting || resumeLoading || Boolean(resumeError)}
                />
              </label>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setResumeLoadAttempt((attempt) => attempt + 1)}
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
                        onChange={() => setSelectedResumeSessionPath(session.path)}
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
        ) : null}

        {mode === "resume" ? (
          <details className="new-pi-session-resume-overrides">
            <summary>Optional model/thinking overrides</summary>
            <PiSessionOverridesFieldset
              ref={overridesRef}
              disabled={starting}
              legend="Optional Pi session overrides"
              modelPickerTitle="Choose session model"
              thinkingPickerTitle="Choose session thinking"
              className="manual-pi-session-overrides compact"
            />
            <p className="modal-help-text manual-pi-session-overrides-help compact">
              Leave unset to use App Settings defaults before the selected session resumes.
            </p>
          </details>
        ) : (
          <>
            <PiSessionOverridesFieldset
              ref={overridesRef}
              disabled={starting}
              legend="Optional Pi session overrides"
              modelPickerTitle={
                mode === "create-task" ? "Choose Create task model" : "Choose session model"
              }
              thinkingPickerTitle={
                mode === "create-task" ? "Choose Create task thinking" : "Choose session thinking"
              }
              className="manual-pi-session-overrides"
            />
            <p className="modal-help-text manual-pi-session-overrides-help">
              {mode === "create-task"
                ? "Overrides apply only to this clarification session, not the eventual task ticket."
                : "No override is selected by default; App Settings defaults still apply when unset."}
            </p>
          </>
        )}

        {epicRequiredError ? (
          <p className="modal-error" role="alert">
            {epicRequiredError}
          </p>
        ) : null}
        {modeValidationErrors.length > 0 ? (
          <ul className="modal-error-list" role="alert">
            {modeValidationErrors.map((validationError) => (
              <li key={validationError}>{validationError}</li>
            ))}
          </ul>
        ) : null}
        {startError ? (
          <div className="modal-error" role="alert">
            {startError}
          </div>
        ) : null}

        <div className="modal-actions new-pi-session-mode-actions">
          <button type="button" className="secondary-button" onClick={onCancel} disabled={starting}>
            Cancel
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void handleSubmit()}
            disabled={!canStart}
          >
            {starting
              ? "Starting…"
              : mode === "create-task"
                ? "Proceed"
                : `Start ${MODE_LABELS[mode].toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
