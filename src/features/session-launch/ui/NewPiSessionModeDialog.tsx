import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { openResumeSessionPaths } from "../domain/resumeAvailability";
import { mergePiSessionTabs, type PiSessionTabInfo } from "../domain/shellModel";
import type {
  GuidedCreateTaskIntake,
  GuidedCreateTaskTemplateId,
} from "../../../lib/guidedTaskCreation";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  validateGuidedCreateTaskIntake,
} from "../../../lib/guidedTaskCreation";
import type { NewPiSessionMode } from "../../../lib/newPiSessionModes";
import { piRpcListSessionsSnapshot, piRpcResolveSessionPath } from "../../../services/piRpc";
import type { EpicSummary, WorkspaceSummary } from "../../../types";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  guidedCreateAutostartChosen,
  newSessionEpicChosen,
} from "../../../store/slices/uiPrefsSlice";
import { selectNewSessionEpicId } from "../../../store/selectors/uiPrefsSelectors";
import type { PiResumeSessionSummary } from "../../../types/piRpc";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { useGuidedTaskImages } from "../hooks/useGuidedTaskImages";
import { GuidedTaskImages } from "./GuidedTaskImages";
import { useEpicTaskTemplates } from "../hooks/useEpicTaskTemplates";
import { isEpicTaskTemplateId, type EpicTaskTemplate } from "../domain/epicTaskTemplates";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverrides,
  type PiSessionOverridesFieldsetHandle,
} from "../../session-interaction/ui/PiSessionOverridesFieldset";
import {
  EpicAssistantFields,
  MODE_LABELS,
  NewPiSessionCreateTaskFields,
  NewPiSessionModeOptions,
  NewPiSessionResumeFields,
  type TaskTypeOption,
} from "./NewPiSessionModeDialogParts";

export type NewPiSessionModeDialogStart = {
  mode: NewPiSessionMode;
  overrides?: PiSessionOverrides;
  implementationOverrides?: PiSessionOverrides;
  epic?: EpicSummary;
  guidedCreateTaskIntake?: GuidedCreateTaskIntake;
  resumeSession?: PiResumeSessionSummary;
};

const GENERAL_TASK_TYPE_OPTION: TaskTypeOption = {
  id: "general",
  label: "General task (no template)",
  description:
    "Use the standard guided task flow for any ticket that does not fit a quick template.",
  filterText: "general General task no template standard guided task flow",
};

function parseEpicIdNumber(epicId: string): number | null {
  const match = /^E(\d+)\b/i.exec(epicId.trim());
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function orderEpicsByDescendingNumericId(epics: readonly EpicSummary[]): EpicSummary[] {
  return epics
    .map((epic, index) => ({ epic, index, numericId: parseEpicIdNumber(epic.id) }))
    .sort((left, right) => {
      if (left.numericId !== null && right.numericId !== null) {
        const numericDifference = right.numericId - left.numericId;
        return numericDifference === 0 ? left.index - right.index : numericDifference;
      }
      if (left.numericId !== null) return -1;
      if (right.numericId !== null) return 1;
      return left.index - right.index;
    })
    .map(({ epic }) => epic);
}

const NO_OPEN_TABS: readonly PiSessionTabInfo[] = [];

export function NewPiSessionModeDialog({
  workspace,
  openTabs,
  onCancel,
  onStart,
}: {
  workspace: WorkspaceSummary | null;
  openTabs?: readonly PiSessionTabInfo[];
  onCancel: () => void;
  onStart: (request: NewPiSessionModeDialogStart) => void | Promise<void>;
}) {
  const epics = useMemo(
    () => orderEpicsByDescendingNumericId(workspace?.epics ?? []),
    [workspace?.epics],
  );
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const rpcSessions = useAppSelector((state) => state.piRpc.sessions);
  const openPaths = useMemo(
    () => openResumeSessionPaths(openTabs ?? NO_OPEN_TABS, rpcSessions),
    [openTabs, rpcSessions],
  );
  // Only membership is retained across the resolver await, never the workspace catalog.
  const currentOpenTabs = useRef(openTabs);
  useLayoutEffect(() => {
    currentOpenTabs.current = openTabs;
  }, [openTabs]);

  function isResumeSessionOpenNow(path: string) {
    const state = store.getState();
    const registered = state.harness.piRpcSessionIds.flatMap((cockpitSessionId) => {
      const sessionId = state.harness.piRpcSessionIdByCockpitId[cockpitSessionId];
      return sessionId ? [{ sessionId, cockpitSessionId }] : [];
    });
    // Registration may arrive in the same microtask as path resolution, before React commits.
    // Local pending tabs remain shell-owned; removed registered tabs must not linger here.
    const local = (currentOpenTabs.current ?? NO_OPEN_TABS).filter(
      (tab) =>
        tab.cockpitSessionId === null ||
        state.harness.piRpcSessionIds.includes(tab.cockpitSessionId),
    );
    return openResumeSessionPaths(mergePiSessionTabs(registered, local), state.piRpc.sessions).has(
      path,
    );
  }
  const existingEpicId = useAppSelector((state) => selectNewSessionEpicId(state, workspace));
  const autostartImplementation = useAppSelector((state) =>
    workspace ? state.uiPrefs.guidedCreateAutostart : false,
  );
  const [mode, setMode] = useState<NewPiSessionMode>("create-task");
  const [createTaskIdea, setCreateTaskIdea] = useState("");
  const [createTaskCategory, setCreateTaskCategory] =
    useState<GuidedCreateTaskTemplateId>("general");
  const [frictionLookbackSessions, setFrictionLookbackSessions] = useState<number>(10);
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [selectedTemplate, setSelectedTemplate] = useState<EpicTaskTemplate>();
  const templates = useEpicTaskTemplates(
    workspace?.root,
    targetMode === "existing" &&
      mode === "create-task" &&
      epics.some((epic) => epic.id === existingEpicId)
      ? existingEpicId
      : undefined,
  );
  const activeTemplate =
    selectedTemplate && templates.catalog.templates.includes(selectedTemplate)
      ? selectedTemplate
      : undefined;
  const images = useGuidedTaskImages(workspace?.root);
  const [launchedSession, setLaunchedSession] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<PiResumeSessionSummary[]>([]);
  const [selectedResumeSessionPath, setSelectedResumeSessionPath] = useState("");
  const [resumeFilter, setResumeFilter] = useState("");
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeLoadAttempt, setResumeLoadAttempt] = useState(0);
  const resumeRequestGeneration = useRef(0);
  const [filterablePickerOpen, setFilterablePickerOpen] = useState(false);
  const createTaskIdeaRef = useRef<HTMLTextAreaElement>(null);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const implementationOverridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const [planningPickerOpen, setPlanningPickerOpen] = useState(false);
  const [implementationPickerOpen, setImplementationPickerOpen] = useState(false);
  const handleFilterablePickerOpenChange = useCallback((open: boolean) => {
    setFilterablePickerOpen(open);
  }, []);

  useModalEscapeClose(
    onCancel,
    !filterablePickerOpen && !planningPickerOpen && !implementationPickerOpen && !starting,
  );

  useEffect(
    () => () => {
      resumeRequestGeneration.current += 1;
    },
    [],
  );

  const taskTypeOptions = useMemo<TaskTypeOption[]>(
    () => [
      GENERAL_TASK_TYPE_OPTION,
      ...GUIDED_CREATE_TASK_CATEGORIES.map((category) => ({
        id: category.id,
        label: category.label,
        description: category.description,
        filterText: `${category.id} ${category.label} ${category.description}`,
      })),
      ...templates.catalog.templates.map((template) => ({
        id: template.id,
        label: template.name,
        description: template.description,
        filterText: `${template.name} ${template.description} ${template.relativePath}`,
      })),
    ],
    [templates.catalog.templates],
  );
  const selectedTaskTypeOption = (isEpicTaskTemplateId(createTaskCategory) && !activeTemplate
    ? undefined
    : taskTypeOptions.find((option) => option.id === createTaskCategory)) ?? {
    id: createTaskCategory,
    label: "Unavailable epic template — choose a task type",
    description: "The selected template is no longer loaded for this target.",
    filterText: "unavailable",
  };
  const selectedEpic = epics.find((epic) => epic.id === existingEpicId) ?? null;
  const epicRequiredError =
    mode === "epic-assistant" && !selectedEpic
      ? "Choose an existing epic to start an epic assistant."
      : null;
  const createTaskIntake: GuidedCreateTaskIntake = useMemo(
    () => ({
      idea: createTaskIdea,
      images: images.images.length ? images.images : undefined,
      autostartImplementation,
      category: createTaskCategory,
      epicTemplate: isEpicTaskTemplateId(createTaskCategory) ? activeTemplate : undefined,
      frictionLookbackSessions:
        createTaskCategory === "friction-scan" ? frictionLookbackSessions : undefined,
      target:
        targetMode === "existing" ? { mode: "existing", epicId: existingEpicId } : { mode: "new" },
    }),
    [
      autostartImplementation,
      activeTemplate,
      createTaskCategory,
      existingEpicId,
      createTaskIdea,
      images.images,
      frictionLookbackSessions,
      targetMode,
    ],
  );
  const createTaskValidation = validateGuidedCreateTaskIntake(createTaskIntake, workspace);
  const modeValidationErrors =
    mode === "create-task" && !createTaskValidation.valid ? createTaskValidation.errors : [];
  const selectedResumeSession = useMemo(
    () =>
      resumeSessions.find(
        (session) => session.path === selectedResumeSessionPath && !openPaths.has(session.path),
      ) ?? null,
    [openPaths, resumeSessions, selectedResumeSessionPath],
  );
  useEffect(() => {
    if (openPaths.has(selectedResumeSessionPath)) setSelectedResumeSessionPath("");
  }, [openPaths, selectedResumeSessionPath]);
  const resumeQuery = resumeFilter.trim();
  const resumeRequiredError =
    mode === "resume" && !resumeLoading && !selectedResumeSession
      ? "Choose a session to resume."
      : null;
  const canStart =
    !starting &&
    !launchedSession &&
    !(mode === "create-task" && (images.pending || images.errors)) &&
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
    const generation = resumeRequestGeneration.current;
    const isCurrent = () => !cancelled && generation === resumeRequestGeneration.current;

    async function loadResumeSessions() {
      setResumeLoading(true);
      setResumeError(null);
      try {
        const result = await piRpcListSessionsSnapshot(resumeQuery || undefined);
        if (!isCurrent()) return;
        setResumeSessions(result.sessions ?? []);
        setSelectedResumeSessionPath((currentPath) =>
          currentPath && result.sessions?.some((session) => session.path === currentPath)
            ? currentPath
            : "",
        );
      } catch (error: unknown) {
        if (!isCurrent()) return;
        setResumeSessions([]);
        setSelectedResumeSessionPath("");
        setResumeError(error instanceof Error ? error.message : String(error));
      } finally {
        if (isCurrent()) setResumeLoading(false);
      }
    }

    const timer = window.setTimeout(() => void loadResumeSessions(), resumeQuery ? 200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, resumeLoadAttempt, resumeQuery]);

  function invalidateResumeResults() {
    resumeRequestGeneration.current += 1;
    setResumeSessions([]);
    setSelectedResumeSessionPath("");
    setResumeLoading(true);
    setResumeError(null);
    setStartError(null);
  }

  function changeResumeFilter(filter: string) {
    if (filter.trim() !== resumeQuery) invalidateResumeResults();
    setResumeFilter(filter);
  }

  function chooseExistingEpic(epicId: string) {
    if (!workspace || !epics.some((epic) => epic.id === epicId)) return;
    dispatch(newSessionEpicChosen({ workspaceRoot: workspace.root, epicId }));
    setTargetMode("existing");
  }

  function chooseMode(nextMode: NewPiSessionMode) {
    if (nextMode !== mode) {
      invalidateResumeResults();
      images.clear();
    }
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
    const generation = resumeRequestGeneration.current;
    try {
      if (mode === "resume" && selectedResumeSession) {
        const path = await piRpcResolveSessionPath(selectedResumeSession.path);
        if (generation !== resumeRequestGeneration.current) return;
        if (path !== selectedResumeSession.path) {
          throw new Error(
            "The selected session file is no longer available. Retry the search and choose another session.",
          );
        }
        if (isResumeSessionOpenNow(path)) {
          throw new Error("This session is already open. Choose another session to resume.");
        }
      }
      await onStart({
        mode,
        overrides: mode === "resume" ? undefined : overridesRef.current?.buildOverrides(),
        implementationOverrides:
          mode === "create-task" && autostartImplementation
            ? implementationOverridesRef.current?.buildOverrides()
            : undefined,
        epic: mode === "epic-assistant" ? (selectedEpic ?? undefined) : undefined,
        guidedCreateTaskIntake: mode === "create-task" ? createTaskIntake : undefined,
        resumeSession: mode === "resume" ? (selectedResumeSession ?? undefined) : undefined,
      });
    } catch (error) {
      if (generation !== resumeRequestGeneration.current) return;
      if (error && typeof error === "object" && "startedSessionId" in error && "message" in error) {
        setLaunchedSession(true);
        setStartError(String(error.message));
      } else {
        setStartError(error instanceof Error ? error.message : String(error));
      }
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
          Choose how this manual AI session should start. Resume restores the session's last-used
          model and thinking; new sessions can use optional overrides.
        </p>

        <NewPiSessionModeOptions mode={mode} disabled={starting} onChooseMode={chooseMode} />

        {mode === "epic-assistant" ? (
          <EpicAssistantFields
            epics={epics}
            selectedEpicId={existingEpicId}
            starting={starting}
            onSelectedEpicIdChange={chooseExistingEpic}
            onPickerOpenChange={handleFilterablePickerOpenChange}
          />
        ) : null}

        {mode === "create-task" ? (
          <NewPiSessionCreateTaskFields
            epics={epics}
            taskTypeOptions={taskTypeOptions}
            selectedTaskTypeOption={selectedTaskTypeOption}
            createTaskCategory={createTaskCategory}
            frictionLookbackSessions={frictionLookbackSessions}
            targetMode={targetMode}
            createTaskEpicId={existingEpicId}
            createTaskIdea={createTaskIdea}
            roughIdeaOptional={Boolean(activeTemplate)}
            createTaskIdeaRef={createTaskIdeaRef}
            onCreateTaskPaste={starting ? undefined : images.paste}
            imageDraft={
              <GuidedTaskImages
                entries={images.entries}
                disabled={starting}
                onRemove={images.remove}
              />
            }
            starting={starting}
            onCreateTaskCategoryChange={(category) => {
              setCreateTaskCategory(category);
              setSelectedTemplate(
                templates.catalog.templates.find((template) => template.id === category),
              );
            }}
            onFrictionLookbackSessionsChange={setFrictionLookbackSessions}
            onCreateTaskEpicIdChange={chooseExistingEpic}
            onCreateTaskIdeaChange={setCreateTaskIdea}
            onTargetModeChange={setTargetMode}
            onPickerOpenChange={handleFilterablePickerOpenChange}
          />
        ) : null}

        {mode === "create-task" ? (
          <>
            {templates.loading ? <p role="status">Loading epic task templates…</p> : null}
            {templates.error ? (
              <p className="modal-error" role="alert">
                Epic templates unavailable: {templates.error}. Fix the folder or reopen Create task
                to retry; built-ins remain available.
              </p>
            ) : null}
            {templates.catalog.diagnostics.length ? (
              <ul className="modal-error-list" aria-label="Epic template diagnostics">
                {templates.catalog.diagnostics.map((diagnostic) => (
                  <li key={diagnostic.relativePath}>
                    {diagnostic.relativePath}: {diagnostic.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}

        {mode === "resume" ? (
          <NewPiSessionResumeFields
            resumeSessions={resumeSessions}
            openSessionPaths={openPaths}
            selectedResumeSessionPath={selectedResumeSessionPath}
            resumeFilter={resumeFilter}
            resumeLoading={resumeLoading}
            resumeError={resumeError}
            resumeRequiredError={resumeRequiredError}
            starting={starting}
            onResumeFilterChange={changeResumeFilter}
            onRetry={() => {
              invalidateResumeResults();
              setResumeLoadAttempt((attempt) => attempt + 1);
            }}
            onSelectedResumeSessionPathChange={(path) => {
              if (!isResumeSessionOpenNow(path)) setSelectedResumeSessionPath(path);
            }}
          />
        ) : null}

        {mode === "resume" ? null : (
          <>
            <PiSessionOverridesFieldset
              ref={overridesRef}
              disabled={starting}
              legend={
                mode === "create-task"
                  ? "Planning session overrides"
                  : "Optional AI session overrides"
              }
              onPickerOpenChange={setPlanningPickerOpen}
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

        {mode === "create-task" ? (
          <PiSessionOverridesFieldset
            ref={implementationOverridesRef}
            disabled={starting || !workspace || !autostartImplementation}
            legend="Implementation autostart overrides"
            modelPickerTitle="Choose implementation model"
            thinkingPickerTitle="Choose implementation thinking"
            onPickerOpenChange={setImplementationPickerOpen}
            className="manual-pi-session-overrides"
          />
        ) : null}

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
          {mode === "create-task" ? (
            <label className="kanban-start-stay-choice">
              <input
                type="checkbox"
                checked={autostartImplementation}
                disabled={starting || !workspace}
                onChange={(event) => {
                  if (workspace) dispatch(guidedCreateAutostartChosen(event.target.checked));
                }}
              />
              Autostart implementation
            </label>
          ) : null}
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
