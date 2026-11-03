import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { flushSessionTiming } from "../state/piTimingPersistence";

// ── Types ──

import type {
  AvailableModel,
  PiResumeSessionSummary,
  QuestionParams,
  TreeEntry,
} from "../../../types/piRpc";

// ── Lib utilities ──

import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import {
  piRpcHydrateActivityEntry,
  piRpcLoadSessionActivity,
  piRpcSendInput,
  piRpcSendAnswer,
  piRpcSendRaw,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import {
  promptSubmitted,
  questionAnswered,
  userInputSent,
  clearActivity,
  clearError,
  activityLoaded,
  activityHydrateRefsRestored,
  sessionPathUpdated,
  compactHydrationFailed,
  compactHydrationReleased,
  compactHydrationStarted,
  compactHydrationSucceeded,
  sessionError,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionStatusSnapshotUpdated,
  sessionUsageReceived,
  sessionCompactionCountReceived,
  sessionUserMessageCountReceived,
  type PiRpcActivityEntry,
} from "../state/piRpcSlice";

import { formatError, formatRelativeTime } from "../../../lib/format";
import { deriveSessionElapsed } from "../../../shared/piSessionStatus";
import { hydrateCompactActivity } from "../application/hydrateActivity";
import { submitSessionPrompt } from "../application/inputCommands";
import { derivePromptHistoryEntriesFromActivityLog } from "../domain/piPromptHistory";
import { resolveMarkdownLinkTarget } from "../../editor/domain/markdownLinks";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import {
  appSettingsOpened,
  cockpitAiMessageInspected,
  cockpitAiToolInspected,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { loadSelectedResumeSessionState } from "../../../store/thunks/piResumeSessionThunks";
import { refreshPiRpcSessionSnapshot } from "../../../services/piRpcRefresh";
import { restorePiResumePreferences } from "../adapters/resumePreferences";
import { openFile } from "../../editor/commands";

// ── Extracted sub-components ──

import { SelectPickerModal } from "./PiSelectPickerModal";
import { ModelPickerModal } from "./PiModelPickerModal";
import { SessionTreeModal } from "./PiSessionTreeModal";
import { SessionThinkingPicker } from "./SessionThinkingPicker";
import { usePiThinkingCapabilities } from "../hooks/usePiThinkingCapabilities";

// ── Hooks ──

import { usePiRpcEvents, type PiRpcEventSetters } from "../../../hooks/usePiRpcEvents";
import { usePiAutocomplete } from "../hooks/usePiAutocomplete";
import { useActivityAutoScroll } from "../hooks/useActivityAutoScroll";
import { usePiHarnessInputController } from "../hooks/usePiHarnessInputController";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
  selectPiResponseMeasurementForSession,
  selectPiToolExecutionForSession,
} from "../state/piRpcSelectors";
import { ActivityFeed } from "./ActivityFeed";
import { createPiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { PiHarnessInputBar } from "./PiHarnessInputBar";
import type { QuestionnaireDraft, QuestionnaireDraftsByInstance } from "../domain/questionnaire";
import { PiHarnessStatusBar } from "./PiHarnessStatusBar";
import { PiAuthDialog } from "./PiAuthDialog";

// ── Main component ──

const EMPTY_ACTIVITY_LOG: PiRpcActivityEntry[] = [];

interface PiHarnessPanelProps {
  sessionId: string;
  cockpitSessionId?: number | null;
  focusCounter?: number;
  onRename?: (name: string) => void;
  onCommandRename?: (name: string) => Promise<void>;
  defaultSessionName?: string;
  initializeName?: boolean;
  generateDefaultSessionName?: () => string;
  draftText?: string;
  onDraftTextChange?: (value: string) => void;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
  onResponseListenerReady?: () => void;
  isActive?: boolean;
}

/**
 * Pi Harness Panel — displays live pi agent activity in a structured feed
 * with an input bar for sending messages to the pi session.
 *
 * A14-compliant: Pi RPC events write data only; UI visibility is derived
 * from data presence or user gestures. Tauri transport lives in services.
 */
export function PiHarnessPanel({
  sessionId,
  cockpitSessionId,
  focusCounter,
  onRename,
  onCommandRename,
  defaultSessionName,
  generateDefaultSessionName,
  draftText,
  onDraftTextChange,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
  onResponseListenerReady,
  isActive = true,
  initializeName = true,
}: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const execution = useAppSelector((state) => selectPiToolExecutionForSession(state, sessionId));
  const responseMeasurement = useAppSelector((state) =>
    selectPiResponseMeasurementForSession(state, sessionId),
  );
  const inspectionSessionPath = useAppSelector(
    (state) => state.piRpc.sessions[sessionId]?.activeSessionPath ?? null,
  );
  const handleInspectTool = useCallback(
    (toolId: string) => {
      if (!isActive || livePiRpcSessionId !== sessionId) return;
      dispatch(cockpitAiToolInspected({ sessionId, sessionPath: inspectionSessionPath, toolId }));
    },
    [dispatch, isActive, livePiRpcSessionId, sessionId, inspectionSessionPath],
  );
  const handleInspectMessage = useCallback(
    (target: AiActivityMessageTarget) => {
      if (!isActive || livePiRpcSessionId !== sessionId) return;
      dispatch(
        cockpitAiMessageInspected({ sessionId, sessionPath: inspectionSessionPath, ...target }),
      );
    },
    [dispatch, isActive, livePiRpcSessionId, sessionId, inspectionSessionPath],
  );
  const [localInputText, setLocalInputText] = useState("");
  const inputText = draftText ?? localInputText;
  const onDraftTextChangeRef = useRef(onDraftTextChange);
  const onRenameRef = useRef(onRename);
  const onCommandRenameRef = useRef(onCommandRename);
  const generateDefaultSessionNameRef = useRef(generateDefaultSessionName);
  useEffect(() => {
    onDraftTextChangeRef.current = onDraftTextChange;
    onRenameRef.current = onRename;
    onCommandRenameRef.current = onCommandRename;
    generateDefaultSessionNameRef.current = generateDefaultSessionName;
  }, [generateDefaultSessionName, onCommandRename, onDraftTextChange, onRename]);
  const setInputText = useCallback((value: string) => {
    const updateDraft = onDraftTextChangeRef.current;
    if (updateDraft) updateDraft(value);
    else setLocalInputText(value);
  }, []);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCockpitPromptRef = useRef<string | null>(null);
  const wasRunningOrCompactingRef = useRef(false);
  const nameInitializationInFlightRef = useRef(false);
  const allowNameInitializationRef = useRef(initializeName);
  const sessionNameFallbackRef = useRef(defaultSessionName?.trim() ?? "");

  // ── Session-scoped data state (written by Pi RPC events only) ──
  // Keep this ownership local to the panel so RPC subscriptions do not depend on
  // extracted runtime hook callbacks or parent draft setter identity.
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactionLabel, setCompactionLabel] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<PiResumeSessionSummary[]>([]);
  const [activeSessionPath, setActiveSessionPath] = useState<string | null>(null);
  const [allCommands, setAllCommands] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);
  const [treeEntries, setTreeEntries] = useState<TreeEntry[]>([]);

  // ── Derived modal visibility (A14: data → visibility, user gesture → close) ──
  const [userClosedModelPicker, setUserClosedModelPicker] = useState(false);
  const [userClosedResumePicker, setUserClosedResumePicker] = useState(false);
  const [userClosedTree, setUserClosedTree] = useState(false);
  const [thinkingPickerTarget, setThinkingPickerTarget] = useState<{
    sessionId: string;
    model: string | null;
  } | null>(null);
  const refreshThinkingCapabilities = usePiThinkingCapabilities(sessionId);
  const [questionDismissed, setQuestionDismissed] = useState(false);
  const [authDialogRequest, setAuthDialogRequest] = useState<{
    mode: "login" | "logout";
    providerRef?: string;
  } | null>(null);

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: "login" | "logout"; providerRef?: string }>)
        .detail;
      setAuthDialogRequest({
        mode: detail?.mode === "logout" ? "logout" : "login",
        providerRef: detail?.providerRef,
      });
    };
    window.addEventListener("pivan-dev-bridge-open-pi-auth-dialog", listener);
    return () => window.removeEventListener("pivan-dev-bridge-open-pi-auth-dialog", listener);
  }, []);

  const showModelPicker = availableModels.length > 0 && !userClosedModelPicker;
  const showResumePicker = resumeSessions.length > 0 && !userClosedResumePicker;
  const showTree = treeEntries.length > 0 && !userClosedTree;

  // ── Autocomplete hook (extracted from inline state) ──
  const ac = usePiAutocomplete(
    inputText,
    allCommands,
    settingsData?.enableSkillCommands as boolean | undefined,
  );
  const { showAutocomplete, autocompleteItems, autocompleteIdx, acRef } = ac;

  // ── Question select: derive picker from Redux (no bridging useEffect) ──
  const activeQuestion = useAppSelector((s: RootState) =>
    sessionId && isActive ? (s.piRpc.sessions[sessionId]?.activeQuestion ?? null) : null,
  );

  // Reset question dismissed flag when a new question arrives — intentional effect
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeQuestion) setQuestionDismissed(false);
  }, [activeQuestion]);

  const selectPicker = useMemo(() => {
    if (questionDismissed) return null;
    if (activeQuestion?.method !== "select") return null;
    const params = activeQuestion.params as QuestionParams;
    if (!params.options?.length) return null;
    return {
      title: params.title ?? "Select an option",
      options: params.options,
    };
  }, [activeQuestion, questionDismissed]);

  // ── Redux-derived session state ──
  const sessionState = useAppSelector((s: RootState) =>
    sessionId && isActive ? s.piRpc.sessions[sessionId] : null,
  );
  const isRunning = sessionState?.isRunning ?? false;
  const isRestoringSession = useAppSelector((s: RootState) =>
    Boolean(s.piRpc.sessions[sessionId]?.isRestoringSession),
  );
  const isConnected = !isRestoringSession && Boolean(sessionState?.isConnected);
  const resumeGeneration = useRef(0);
  const invalidateResume = useCallback(() => {
    resumeGeneration.current += 1;
  }, []);
  useEffect(() => invalidateResume, [invalidateResume, sessionId]);
  const defaultPiModel = useAppSelector((s: RootState) => s.uiPrefs.defaultPiModel);
  const defaultPiThinking = useAppSelector((s: RootState) => s.uiPrefs.defaultPiThinkingLevel);
  const status = sessionState?.status ?? "disconnected";
  const sessionStatusSnapshot = useAppSelector((s: RootState) =>
    selectPiSessionStatusSnapshotForSession(s, sessionId),
  );
  const { currentModel, contextWindow, currentThinkingLevel, contextPct, turnCount, sessionCost } =
    sessionStatusSnapshot;
  const durableSessionPath = sessionState?.activeSessionPath ?? activeSessionPath;
  const activityLog = useAppSelector((s: RootState) =>
    isActive ? selectPiRpcActivityLogForSession(s, sessionId) : EMPTY_ACTIVITY_LOG,
  );
  const sessionElapsed = deriveSessionElapsed(activityLog);
  const promptHistoryEntries = useMemo(
    () => derivePromptHistoryEntriesFromActivityLog(activityLog),
    [activityLog],
  );
  const error = sessionState?.error ?? null;
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const cockpitTaskArtifacts = useAppSelector((s: RootState) =>
    cockpitSessionId === undefined || cockpitSessionId === null
      ? null
      : (s.sessions.byId[cockpitSessionId] ?? null),
  );
  const resolveFileReference = useMemo(
    () =>
      createPiMarkdownFileReferenceResolver([
        cockpitTaskArtifacts?.cockpitChecklistPath,
        cockpitTaskArtifacts?.cockpitTracePath,
        cockpitTaskArtifacts?.cockpitFrictionPath,
        cockpitTaskArtifacts?.cockpitPlanPath,
        cockpitTaskArtifacts?.cockpitTechSpecPath,
      ]),
    [cockpitTaskArtifacts],
  );
  const handleActivityMarkdownLinkClick = useCallback(
    async (rawHref: string | undefined) => {
      const target = resolveMarkdownLinkTarget(
        `${workspaceRoot ?? ""}/__pi_rpc_activity__.md`,
        rawHref,
      );

      if (target.type === "external") {
        try {
          await openUrl(target.href);
          dispatch(workspaceErrorSet(null));
        } catch (openError) {
          dispatch(workspaceErrorSet(formatError(openError, `open URL ${target.href}`)));
        }
        return;
      }

      if (target.type === "unsupported") {
        dispatch(workspaceErrorSet(`Unsupported Pi markdown link protocol: ${target.href}`));
        return;
      }

      if (target.type === "ignore") return;

      try {
        // Document operations own success/error publication. A handled native
        // read rejection resolves this thunk too; do not erase its diagnostic.
        await dispatch(openFile({ path: target.path, source: "project" })).unwrap();
      } catch (openError) {
        dispatch(workspaceErrorSet(formatError(openError, `open link ${rawHref}`)));
      }
    },
    [dispatch, workspaceRoot],
  );

  useEffect(() => {
    const wasRunningOrCompacting = wasRunningOrCompactingRef.current;
    const isNowRunningOrCompacting = isRunning || isCompacting;
    wasRunningOrCompactingRef.current = isNowRunningOrCompacting;
    if (!isActive || !durableSessionPath || isNowRunningOrCompacting || !wasRunningOrCompacting)
      return;

    let cancelled = false;
    void piRpcLoadSessionActivity(durableSessionPath)
      .then((history) => {
        if (cancelled) return;
        dispatch(
          activityHydrateRefsRestored({
            sessionId,
            entries: history.entries,
            sessionPath: history.sessionPath,
          }),
        );
      })
      .catch((error: unknown) => {
        console.warn("Failed to refresh Pi session activity hydration refs", error);
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch, durableSessionPath, isActive, isCompacting, isRunning, sessionId]);

  const canHydrateCompactEntry = useCallback(
    (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) =>
      Boolean(entry.hydrateRef || durableSessionPath),
    [durableSessionPath],
  );

  const handleHydrateCompactEntry = useCallback(
    (compactId: string) => {
      if (!sessionId) return;
      const compactEntry = activityLog.find(
        (entry): entry is Extract<(typeof activityLog)[number], { type: "compact" }> =>
          entry.type === "compact" && entry.id === compactId,
      );
      if (!compactEntry) return;
      // Opening an already-loaded Debug disclosure acquires the Session lease too.
      dispatch(compactHydrationStarted({ sessionId, compactId }));
      if (compactEntry.hydrateStatus === "loading" || compactEntry.hydratedEntry) return;
      void (async () => {
        const entry = await hydrateCompactActivity(
          { compactId, activityLog, sessionPath: durableSessionPath },
          {
            loadHistory: piRpcLoadSessionActivity,
            restoreReferences: (history) =>
              dispatch(activityHydrateRefsRestored({ sessionId, ...history })),
            hydrate: piRpcHydrateActivityEntry,
          },
        );
        dispatch(compactHydrationSucceeded({ sessionId, compactId, entry }));
        dispatch(workspaceErrorSet(null));
      })().catch((hydrateError: unknown) => {
        const message = formatError(hydrateError, "hydrate Pi activity entry");
        dispatch(compactHydrationFailed({ sessionId, compactId, error: message }));
      });
    },
    [activityLog, dispatch, durableSessionPath, sessionId],
  );

  const handleReleaseCompactEntry = useCallback(
    (compactId: string) => {
      if (!sessionId) return;
      dispatch(compactHydrationReleased({ sessionId, compactId }));
    },
    [dispatch, sessionId],
  );

  // ── Focus input when parent signals ──
  useEffect(() => {
    if (focusCounter && focusCounter > 0) {
      inputRef.current?.focus();
    }
  }, [focusCounter]);

  // ── Restore focus when pickers close ──
  useEffect(() => {
    inputRef.current?.focus();
  }, [userClosedModelPicker, userClosedResumePicker, userClosedTree, thinkingPickerTarget]);

  useEffect(() => {
    const nextDefault = defaultSessionName?.trim();
    if (nextDefault && !nameInitializationInFlightRef.current) {
      sessionNameFallbackRef.current = nextDefault;
    }
  }, [defaultSessionName]);

  const prepareSessionNameChange = useCallback(() => {
    allowNameInitializationRef.current = true;
    nameInitializationInFlightRef.current = false;
    sessionNameFallbackRef.current =
      generateDefaultSessionNameRef.current?.().trim() || sessionNameFallbackRef.current;
  }, []);

  const setConfirmedSessionName = useCallback(
    (name: string | null) => {
      if (name) {
        nameInitializationInFlightRef.current = false;
        onRenameRef.current?.(name);
        return;
      }
      const fallback = sessionNameFallbackRef.current;
      const commandRename = onCommandRenameRef.current;
      if (
        !allowNameInitializationRef.current ||
        !fallback ||
        !commandRename ||
        nameInitializationInFlightRef.current
      )
        return;
      nameInitializationInFlightRef.current = true;
      void commandRename(fallback).catch((error: unknown) => {
        nameInitializationInFlightRef.current = false;
        dispatch(
          sessionError({
            sessionId,
            message: formatError(error, "initialize AI session name"),
            quiet: false,
          }),
        );
      });
    },
    [dispatch, sessionId],
  );

  useLayoutEffect(() => {
    // Invalidate user picker intent across runtime identity/model/connection changes,
    // including A→B→A; stale capability replies cannot revive old choices.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThinkingPickerTarget(null);
  }, [sessionId, currentModel, isConnected, activeSessionPath]);

  // ── Tauri event listeners (hook delegates transport and detailed routing) ──
  const rpcSetters = useMemo(
    (): PiRpcEventSetters => ({
      setCurrentModel: (currentModel, contextWindow) =>
        dispatch(sessionStatusSnapshotUpdated({ sessionId, currentModel, contextWindow })),
      setCurrentThinkingLevel: (currentThinkingLevel) =>
        dispatch(sessionStatusSnapshotUpdated({ sessionId, currentThinkingLevel })),
      setContextPct: (contextPct) =>
        dispatch(sessionStatusSnapshotUpdated({ sessionId, contextPct })),
      setSessionCost: (sessionCost) =>
        dispatch(sessionStatusSnapshotUpdated({ sessionId, sessionCost })),
      setSessionUsage: (sessionUsage, sessionPath) =>
        dispatch(sessionUsageReceived({ sessionId, sessionUsage, sessionPath })),
      setSessionCompactionCount: (sessionCompactionCount, sessionPath) =>
        dispatch(
          sessionCompactionCountReceived({ sessionId, sessionCompactionCount, sessionPath }),
        ),
      setSessionUserMessageCount: (sessionUserMessageCount, sessionPath) =>
        dispatch(
          sessionUserMessageCountReceived({ sessionId, sessionUserMessageCount, sessionPath }),
        ),
      setTurnCount: (turnCount) => dispatch(sessionStatusSnapshotUpdated({ sessionId, turnCount })),
      setAvailableModels: (models) => {
        setAvailableModels(models);
        setUserClosedModelPicker(false);
      },
      refreshThinkingCapabilities,
      setAllCommands,
      setResumeSessions: (sessions) => {
        setResumeSessions(sessions);
        setUserClosedResumePicker(false);
      },
      setInputText,
      setSettingsData: (data) => {
        setSettingsData(data);
      },
      setTreeEntries: (entries) => {
        setTreeEntries(entries);
        setUserClosedTree(false);
      },
      setIsCompacting,
      setCompactionLabel,
      setConfirmedSessionName,
      prepareSessionNameChange,
      inputRef,
    }),
    [
      dispatch,
      prepareSessionNameChange,
      refreshThinkingCapabilities,
      sessionId,
      setConfirmedSessionName,
      setInputText,
    ],
  );

  usePiRpcEvents(
    sessionId,
    cockpitSessionId ?? null,
    pendingCockpitPromptRef,
    dispatch,
    rpcSetters,
    workspaceRoot,
    cockpitSessionId == null ? undefined : onResponseListenerReady,
  );

  // Global display/command configuration only; never seeds effective thinking.
  useEffect(() => {
    if (!isActive || !isConnected || settingsData !== null) return;
    void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
  }, [isActive, isConnected, sessionId, settingsData]);

  const {
    activityFeedRef,
    activityFeedContentRef,
    activityFeedBottomRef,
    resumeActivityFollow,
    handleScroll,
    handleActivityWheel,
    handleActivityPointerDown,
    handleActivityTouchStart,
    handleActivityTouchEnd,
    handleActivityKeyDown,
  } = useActivityAutoScroll({ activityVersion: activityLog, enabled: isActive });

  useLayoutEffect(() => {
    const textarea = inputRef.current;
    const panel = panelRef.current;
    if (!isActive || !textarea || !panel) return;
    let measuredWidth = 0;
    let measuredHeight = 0;
    const resizeInput = () => {
      const { clientWidth: width, clientHeight: height } = panel;
      // The Session dock can mount in the hidden fallback portal before it is visible.
      if (width === 0 || height === 0) {
        measuredWidth = measuredHeight = 0;
        return;
      }
      if (width === measuredWidth && height === measuredHeight) return;
      measuredWidth = width;
      measuredHeight = height;
      const maxHeight = Math.max(32, Math.floor(height * 0.5));
      textarea.style.height = "0px";
      // scrollHeight includes padding, but not the border of this border-box textarea.
      const contentHeight = textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
      textarea.style.height = `${Math.max(32, Math.min(contentHeight, maxHeight))}px`;
      textarea.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
    };
    resizeInput();
    const observer = new ResizeObserver(resizeInput);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [inputText, isActive]);

  const openSettings = useCallback(() => {
    dispatch(appSettingsOpened("pi"));
  }, [dispatch]);

  const {
    handleSend,
    handleKeyDown,
    handlePaste,
    handleRemoveImageAttachment,
    pendingImageAttachments,
  } = usePiHarnessInputController({
    sessionId,
    inputText,
    setInputText,
    inputRef,
    pendingCockpitPromptRef,
    isRunning,
    canSend: !isRestoringSession,
    isCompacting,
    setIsCompacting,
    setCompactionLabel,
    dispatch,
    autocomplete: ac,
    promptHistoryEntries,
    onRename: onCommandRename ?? onRename,
    onRequestSettings: openSettings,
    onPromptSubmit: resumeActivityFollow,
    onAuthCommand: setAuthDialogRequest,
  });

  const handleQuestionnaireAnswers = useCallback(
    (message: string) => {
      const text = message.trim();
      if (!text || isRestoringSession || isRunning || isCompacting) return;
      const requestId = crypto.randomUUID();
      void submitSessionPrompt(
        { sessionId, text, displayText: text, requestId },
        {
          recordInput: (displayText) => {
            pendingCockpitPromptRef.current = displayText;
            dispatch(userInputSent({ sessionId, text: displayText }));
            dispatch(promptSubmitted({ sessionId, requestId }));
          },
          send: piRpcSendInput,
        },
      );
    },
    [dispatch, isRestoringSession, isCompacting, isRunning, pendingCockpitPromptRef, sessionId],
  );

  // ── Answer a question ──
  const handleAnswer = useCallback(
    (value: string) => {
      if (!activeQuestion) return;
      dispatch(questionAnswered({ sessionId, id: activeQuestion.id }));
      void piRpcSendAnswer(sessionId, activeQuestion.id, value);
    },
    [dispatch, activeQuestion, sessionId],
  );

  if (!isActive) {
    return (
      <div className="pi-panel pi-panel-inactive" ref={panelRef} aria-hidden="true">
        <div className="pi-session-inactive-placeholder">Inactive AI session paused</div>
      </div>
    );
  }

  return (
    <div className="pi-panel" ref={panelRef}>
      {/* Active question banner */}
      {activeQuestion && activeQuestion.method !== "select" && (
        <div className="pi-question-banner">
          <div className="pi-question-text">
            🤖 Pi asks:{" "}
            {(activeQuestion.params as QuestionParams).title ??
              (activeQuestion.params as QuestionParams).message ??
              "Please answer"}
          </div>
          <div className="pi-question-actions">
            {activeQuestion.method === "confirm" && (
              <>
                <button
                  className="secondary-button compact-button"
                  onClick={() => handleAnswer("true")}
                >
                  Yes
                </button>
                <button
                  className="secondary-button compact-button"
                  onClick={() => handleAnswer("false")}
                >
                  No
                </button>
              </>
            )}
            {activeQuestion.method === "input" && (
              <input
                className="modal-input pi-question-input"
                type="text"
                placeholder="Type your answer..."
                onKeyDown={(e) => {
                  if (e.key === "Escape") return;
                  if (e.key === "Enter") handleAnswer((e.target as HTMLInputElement).value);
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Select method — derived from activeQuestion (no bridging useEffect) */}
      {selectPicker && (
        <SelectPickerModal
          title={selectPicker.title}
          items={selectPicker.options}
          filterPlaceholder="Filter options..."
          renderItem={(item) => <>{item as string}</>}
          filterMatch={(item, q) => (item as string).toLowerCase().includes(q)}
          onSelect={(item) => handleAnswer(item as string)}
          onClose={() => setQuestionDismissed(true)}
        />
      )}

      {/* Compaction status banner */}
      {isCompacting && (
        <div className="pi-compaction-banner" role="status" aria-live="polite">
          {compactionLabel ?? "Auto-compacting..."}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="pi-error-banner">
          <span>⚠️ {error}</span>
          <button
            className="pi-error-close"
            onClick={() => dispatch(clearError(sessionId))}
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      )}

      {/* Activity feed */}
      <div
        className="pi-activity-feed"
        ref={activityFeedRef}
        onScroll={handleScroll}
        onWheel={handleActivityWheel}
        onPointerDown={handleActivityPointerDown}
        onTouchStart={handleActivityTouchStart}
        onTouchEnd={handleActivityTouchEnd}
        onTouchCancel={handleActivityTouchEnd}
        onKeyDown={handleActivityKeyDown}
        tabIndex={0}
      >
        <div className="pi-activity-feed-content" ref={activityFeedContentRef}>
          {activityLog.length === 0 && status === "disconnected" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-title">Pi Harness Panel</div>
              <div className="pi-placeholder-text">
                Connecting to AI session... Type a message below to begin.
              </div>
            </div>
          )}
          {activityLog.length === 0 && status === "connecting" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-text">Connecting to pi...</div>
            </div>
          )}
          {activityLog.length === 0 && status === "connected" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-text">Type a message below to start.</div>
              {availableModels.length === 0 ? (
                <div className="pi-auth-onboarding-hint" role="note">
                  <strong>No usable Pi models are currently available.</strong>
                  <span>
                    Type <code>/login</code> to sign in with OAuth/subscription or save an API key
                    inside Pivan. This hint is informational and does not block the session.
                  </span>
                </div>
              ) : null}
            </div>
          )}
          <ActivityFeed
            onInspectMessage={handleInspectMessage}
            onInspectTool={handleInspectTool}
            activityLog={activityLog}
            isRunning={isRunning}
            hideThinking={settingsData?.hideThinking as boolean | undefined}
            onOpenMarkdownLink={handleActivityMarkdownLinkClick}
            resolveFileReference={resolveFileReference}
            onSubmitQuestionnaireAnswers={handleQuestionnaireAnswers}
            onHydrateCompactEntry={handleHydrateCompactEntry}
            onReleaseCompactEntry={handleReleaseCompactEntry}
            canHydrateCompactEntry={canHydrateCompactEntry}
            questionnaireDrafts={questionnaireDrafts}
            onQuestionnaireDraftChange={onQuestionnaireDraftChange}
            onClearQuestionnaireDraft={onClearQuestionnaireDraft}
          />
          <div ref={activityFeedBottomRef} aria-hidden="true" />
        </div>
      </div>

      {/* Input bar */}
      <PiHarnessStatusBar
        status={status}
        waitingForModel={isActive && sessionStatusSnapshot.waitingForModel}
        isCompacting={isCompacting}
        compactionLabel={compactionLabel}
        currentModel={currentModel}
        contextWindow={contextWindow}
        currentThinkingLevel={currentThinkingLevel}
        contextPct={contextPct}
        turnCount={turnCount}
        sessionCost={sessionCost}
        elapsed={sessionElapsed}
        measurement={responseMeasurement}
        execution={execution}
        onOpenModelPicker={() => {
          setUserClosedModelPicker(false);
          void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
        }}
        onOpenThinkingPicker={() => {
          if (!isConnected || !isActive || isRestoringSession) return;
          setThinkingPickerTarget({ sessionId, model: currentModel });
          refreshThinkingCapabilities(currentModel);
        }}
      />
      <PiHarnessInputBar
        inputRef={inputRef}
        acRef={acRef}
        inputText={inputText}
        isConnected={isConnected}
        isRunning={isRunning}
        isCompacting={isCompacting}
        showAutocomplete={showAutocomplete}
        autocompleteItems={autocompleteItems}
        autocompleteIdx={autocompleteIdx}
        pendingImageAttachments={pendingImageAttachments}
        onInputChange={setInputText}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onSend={() => handleSend()}
        onRemoveImageAttachment={handleRemoveImageAttachment}
      />

      {authDialogRequest ? (
        <PiAuthDialog
          mode={authDialogRequest.mode}
          providerRef={authDialogRequest.providerRef}
          onClose={() => setAuthDialogRequest(null)}
          onComplete={(message) => {
            dispatch(sessionStatusSnapshotUpdated({ sessionId, currentModel }));
            void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
            void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_state" }));
            dispatch(workspaceErrorSet(message));
          }}
        />
      ) : null}

      {/* Model picker modal — visibility derived from data presence */}
      {showModelPicker && (
        <ModelPickerModal
          models={availableModels}
          sessionId={sessionId}
          onClose={() => setUserClosedModelPicker(true)}
        />
      )}

      {/* Resume session picker — visibility derived from data presence */}
      {showResumePicker && (
        <SelectPickerModal
          title="Resume Session"
          items={resumeSessions}
          filterPlaceholder="Filter sessions..."
          renderItem={(item) => {
            const s = item as (typeof resumeSessions)[0];
            return (
              <>
                <span className="pi-autocomplete-name">{s.label}</span>
                <span className="dimmed" style={{ marginLeft: 8 }}>
                  {formatRelativeTime(s.timestamp)}
                </span>
              </>
            );
          }}
          filterMatch={(item, q) => {
            const s = item as (typeof resumeSessions)[0];
            return s.label.toLowerCase().includes(q);
          }}
          onSelect={(item) => {
            const s = item as (typeof resumeSessions)[0];
            if (isRestoringSession) return;
            const generation = ++resumeGeneration.current;
            const isCurrent = () => generation === resumeGeneration.current;
            dispatch(sessionRestorationStarted(sessionId));
            void (async () => {
              await flushSessionTiming(sessionId);
              if (!isCurrent()) return;
              const history = await piRpcLoadSessionActivity(s.path);
              if (!isCurrent()) return;
              await piRpcSendRawAndWaitForResponse(
                sessionId,
                JSON.stringify({
                  type: "switch_session",
                  sessionPath: s.path,
                  id: crypto.randomUUID(),
                }),
                ["resume_session", "switch_session"],
              );
              if (!isCurrent()) return;
              await restorePiResumePreferences({
                sessionId,
                savedSettings: history.savedSettings,
                defaultModel: defaultPiModel,
                defaultThinking: defaultPiThinking,
                isCurrent,
              });
              if (!isCurrent()) return;
              setActiveSessionPath(s.path);
              dispatch(sessionPathUpdated({ sessionId, sessionPath: s.path }));
              await loadSelectedResumeSessionState({
                dispatch,
                rpcSessionId: sessionId,
                cockpitSessionId,
                session: s,
                workspace: workspaceSummary ?? null,
                workspaceRoot,
                isCurrent,
              });
              if (isCurrent()) {
                dispatch(sessionRestorationCompleted(sessionId));
                refreshPiRpcSessionSnapshot(sessionId);
              }
            })().catch((error: unknown) => {
              if (isCurrent())
                dispatch(
                  sessionError({ sessionId, message: formatError(error, "resume session") }),
                );
            });
            setUserClosedResumePicker(true);
            setResumeSessions([]);
          }}
          onClose={() => setUserClosedResumePicker(true)}
        />
      )}

      <SessionThinkingPicker
        sessionId={sessionId}
        target={thinkingPickerTarget}
        isActive={isActive}
        onClose={() => setThinkingPickerTarget(null)}
      />

      {/* Session tree modal — visibility derived from data presence */}
      {showTree && (
        <SessionTreeModal
          entries={treeEntries}
          onBranch={(entryId) => {
            if (activeSessionPath) {
              void piRpcLoadSessionActivity(activeSessionPath, entryId)
                .then((history) => {
                  dispatch(
                    activityLoaded({
                      sessionId,
                      entries: history.entries,
                      sessionPath: history.sessionPath,
                    }),
                  );
                })
                .catch((error: unknown) => {
                  console.warn("Failed to load fork base activity", error);
                  dispatch(clearActivity(sessionId));
                });
            } else {
              dispatch(clearActivity(sessionId));
            }
            void piRpcSendRaw(sessionId, JSON.stringify({ type: "session_branch", entryId }));
            setUserClosedTree(true);
            setTreeEntries([]);
          }}
          onClose={() => setUserClosedTree(true)}
        />
      )}
    </div>
  );
}
