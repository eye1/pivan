import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSessionTiming } from "../state/piTimingPersistence";
import { forkSessionHistory } from "../application/sessionFork";
import { createSessionNameInitialization } from "../application/sessionNameInitialization";
import {
  createActivityReferenceRefresh,
  inspectLiveSessionActivity,
  openSessionActivityLink,
} from "../state/panelActivityEffects";
import { createPanelSessionChangeGuard, startPanelResume } from "../state/panelSessionResume";
import { refreshAfterSessionAuth, sessionStatusEvents } from "../state/panelSessionStatus";

import type { PiResumeSessionSummary, QuestionParams, TreeEntry } from "../../../types/piRpc";

import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { selectAiSessionDefaults } from "../../../store/selectors/uiPrefsSelectors";
import { piRpcSendAnswer, piRpcSendRaw } from "../../../services/piRpc";
import {
  questionAnswered,
  messageLikeToggled,
  clearError,
  sessionError,
  type PiRpcActivityEntry,
} from "../state/piRpcSlice";

import { formatError, formatRelativeTime } from "../../../lib/format";
import { createCompactionRequestTracker } from "../../../shared/pi";
import { deriveSessionRangeElapsed } from "../../../shared/piSessionStatus";
import { usePiActivityHydration } from "../hooks/usePiActivityHydration";
import { derivePromptHistoryEntriesFromActivityLog } from "../domain/piPromptHistory";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { appSettingsOpened } from "../../../store/slices/uiPrefsSlice";
import { forkAndPublishSessionHistory } from "../../../store/thunks/piResumeSessionThunks";

import { SelectPickerModal } from "./PiSelectPickerModal";
import { ModelPickerModal } from "./PiModelPickerModal";
import { SessionTreeModal } from "./PiSessionTreeModal";
import { PiForkConfirmDialog } from "./PiForkConfirmDialog";
import { usePiForkConfirmation } from "../hooks/usePiForkConfirmation";
import { SessionThinkingPicker } from "./SessionThinkingPicker";
import { usePiThinkingCapabilities } from "../hooks/usePiThinkingCapabilities";
import { useSessionModelPicker } from "../hooks/useSessionModelPicker";

import { usePiRpcEvents, type PiRpcEventSetters } from "../../../hooks/usePiRpcEvents";
import { usePiAutocomplete } from "../hooks/usePiAutocomplete";
import { useActivityAutoScroll } from "../hooks/useActivityAutoScroll";
import { usePiHarnessInputController } from "../hooks/usePiHarnessInputController";
import { useOpenFormDraft, useReportUnsentInput } from "../hooks/useReportUnsentInput";
import { WatcherWaitingNotice } from "./WatcherWaitingNotice";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
  selectPiResponseMeasurementForSession,
  selectPiToolExecutionForSession,
  piSessionStatusWord,
} from "../state/piRpcSelectors";
import { PiHarnessTranscript } from "./PiHarnessTranscript";
import { MessageLikesContext } from "./MessageLikeButton";
import { createPiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { PiHarnessInputBar } from "./PiHarnessInputBar";
import { endedSessionNotice } from "../domain/endedSessionNotice";
import type { QuestionnaireDraft, QuestionnaireDraftsByInstance } from "../domain/questionnaire";
import { PiHarnessStatusBar } from "./PiHarnessStatusBar";
import { PiAuthDialog } from "./PiAuthDialog";

const EMPTY_ACTIVITY_LOG: PiRpcActivityEntry[] = [];

function useMessageLikes(sessionId: string) {
  const dispatch = useAppDispatch();
  const likes = useAppSelector(({ piRpc }) => piRpc.sessions[sessionId]?.messageLikes);
  return useMemo(
    () => ({
      likes,
      toggle: (entryId: string, text: string) =>
        dispatch(messageLikeToggled({ sessionId, entryId, text })),
    }),
    [dispatch, likes, sessionId],
  );
}

interface PiHarnessPanelProps {
  sessionId: string;
  cockpitSessionId?: number | null;
  focusCounter?: number;
  showLatest?: number;
  onRename?: (name: string) => void;
  onCommandRename?: (name: string) => Promise<void>;
  defaultSessionName?: string;
  initializeName?: boolean;
  generateDefaultSessionName?: () => string;
  draftText?: string;
  onDraftTextChange?: (value: string) => void;
  registerCloseInputCheck?: (check: () => boolean) => () => void;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
  onResponseListenerReady?: () => void;
  isActive?: boolean;
  retainTranscript?: boolean;
  transcriptDocked?: boolean;
  copyAssistantReply?: boolean;
  continuesElsewhere?: boolean;
}

export function PiHarnessPanel({
  sessionId,
  cockpitSessionId,
  focusCounter,
  showLatest,
  onRename,
  onCommandRename,
  defaultSessionName,
  generateDefaultSessionName,
  draftText,
  onDraftTextChange,
  registerCloseInputCheck,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
  onResponseListenerReady,
  isActive = true,
  retainTranscript = false,
  transcriptDocked = true,
  copyAssistantReply,
  continuesElsewhere,
  initializeName = true,
}: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const showTranscript = isActive || retainTranscript;
  const execution = useAppSelector((state) => selectPiToolExecutionForSession(state, sessionId));
  const responseMeasurement = useAppSelector((state) =>
    selectPiResponseMeasurementForSession(state, sessionId),
  );
  const inspectionSessionPath = useAppSelector(
    (state) => state.piRpc.sessions[sessionId]?.activeSessionPath ?? null,
  );
  const handleInspectTool = useCallback(
    (toolId: string) =>
      inspectLiveSessionActivity(dispatch, sessionId, inspectionSessionPath, toolId),
    [dispatch, sessionId, inspectionSessionPath],
  );
  const handleInspectMessage = useCallback(
    (target: AiActivityMessageTarget) =>
      inspectLiveSessionActivity(dispatch, sessionId, inspectionSessionPath, target),
    [dispatch, sessionId, inspectionSessionPath],
  );
  const [localInputText, setLocalInputText] = useState("");
  const inputText = draftText ?? localInputText;
  const selectionRef = useRef<{
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | null>(null);
  const onDraftTextChangeRef = useRef(onDraftTextChange);
  const [nameInitialization] = useState(() =>
    createSessionNameInitialization(initializeName, defaultSessionName),
  );
  useEffect(() => {
    onDraftTextChangeRef.current = onDraftTextChange;
    nameInitialization.setCallbacks({ onRename, onCommandRename, generateDefaultSessionName });
  }, [
    nameInitialization,
    generateDefaultSessionName,
    onCommandRename,
    onDraftTextChange,
    onRename,
  ]);
  const setInputText = useCallback((value: string) => {
    if (!value) selectionRef.current = null;
    const updateDraft = onDraftTextChangeRef.current;
    if (updateDraft) updateDraft(value);
    else setLocalInputText(value);
  }, []);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [dismissedQuestions, setDismissedQuestions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const dismissQuestionnaire = useCallback((key: string) => {
    setDismissedQuestions((previous) => new Set(previous).add(key));
    inputRef.current?.focus({ preventScroll: true });
  }, []);
  const captureSelection = useCallback((textarea: HTMLTextAreaElement) => {
    if (!textarea.value) {
      selectionRef.current = null;
      return;
    }
    selectionRef.current = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      direction: textarea.selectionDirection,
    };
  }, []);
  useLayoutEffect(() => {
    if (!inputText) selectionRef.current = null;
  }, [inputText]);
  useLayoutEffect(() => {
    const textarea = inputRef.current;
    if (!isActive || !textarea) return;
    const selection = selectionRef.current;
    if (selection && textarea.value) {
      const end = Math.min(selection.end, textarea.value.length);
      textarea.setSelectionRange(Math.min(selection.start, end), end, selection.direction);
    } else if (!textarea.value) {
      selectionRef.current = null;
    }
    return () => captureSelection(textarea);
  }, [captureSelection, isActive, sessionId]);
  const [refreshActivityReferences] = useState(createActivityReferenceRefresh);

  const { picker: modelPicker, view: modelChoices } = useSessionModelPicker(sessionId);
  const [compactionRequests] = useState(createCompactionRequestTracker);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactionLabel, setCompactionLabel] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<PiResumeSessionSummary[]>([]);
  const [activeSessionPath, setActiveSessionPath] = useState<string | null>(null);
  const [allCommands, setAllCommands] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);
  const [treeEntries, setTreeEntries] = useState<TreeEntry[]>([]);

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

  const showResumePicker = resumeSessions.length > 0 && !userClosedResumePicker;
  const showTree = treeEntries.length > 0 && !userClosedTree;

  const ac = usePiAutocomplete(
    inputText,
    allCommands,
    settingsData?.enableSkillCommands as boolean | undefined,
  );
  const { showAutocomplete, autocompleteItems, autocompleteIdx, acRef } = ac;

  const activeQuestion = useAppSelector((s: RootState) =>
    sessionId && isActive ? (s.piRpc.sessions[sessionId]?.activeQuestion ?? null) : null,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A new question must clear dismissal of the previous question, while dismissing the current one stays a user gesture.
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

  const sessionState = useAppSelector((s: RootState) =>
    sessionId && isActive ? s.piRpc.sessions[sessionId] : null,
  );
  const messageLikes = useMessageLikes(sessionId);
  const isRunning = sessionState?.isRunning ?? false;
  const isRestoringSession = useAppSelector((s: RootState) =>
    Boolean(s.piRpc.sessions[sessionId]?.isRestoringSession),
  );
  const isConnected = !isRestoringSession && Boolean(sessionState?.isConnected);
  const attachmentIdentity = useAppSelector(({ piRpc }) => {
    const session = piRpc.sessions[sessionId];
    return JSON.stringify([
      session?.connectionGeneration,
      session?.activityIdentityGeneration,
      activeSessionPath,
      Boolean(session?.isConnected && !session.isRestoringSession),
    ]);
  });
  const [sessionChangeGuard] = useState(createPanelSessionChangeGuard);
  useEffect(() => sessionChangeGuard.invalidate, [sessionChangeGuard, sessionId]);
  const beginSessionChange = () =>
    sessionChangeGuard.begin(dispatch, sessionId, sessionState?.connectionGeneration);
  const aiSessionDefaults = useAppSelector(selectAiSessionDefaults);
  const status = piSessionStatusWord(sessionState);
  const sessionStatusSnapshot = useAppSelector((s: RootState) =>
    selectPiSessionStatusSnapshotForSession(s, sessionId),
  );
  const { currentModel, contextWindow, currentThinkingLevel, contextPct, turnCount, sessionCost } =
    sessionStatusSnapshot;
  const durableSessionPath = inspectionSessionPath ?? activeSessionPath;
  const activityLog = useAppSelector((s: RootState) =>
    showTranscript ? selectPiRpcActivityLogForSession(s, sessionId) : EMPTY_ACTIVITY_LOG,
  );
  const transcriptIsRunning = useAppSelector(
    (s) => showTranscript && Boolean(s.piRpc.sessions[sessionId]?.isRunning),
  );
  const transcriptStatus = useAppSelector((s) =>
    showTranscript ? (s.piRpc.sessions[sessionId]?.status ?? "disconnected") : "disconnected",
  );
  const sessionElapsed = deriveSessionRangeElapsed(sessionState?.activityRange);
  const promptHistoryEntries = useMemo(
    () => derivePromptHistoryEntriesFromActivityLog(activityLog),
    [activityLog],
  );
  const error = sessionState?.connectionErrorSeen ? null : (sessionState?.error ?? null);
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const endedNotice =
    status === "ended"
      ? endedSessionNotice(workspaceSummary, inspectionSessionPath, continuesElsewhere)
      : undefined;
  const workspaceRoot = workspaceSummary?.root ?? null;
  const cockpitTaskArtifacts = useAppSelector((s: RootState) =>
    cockpitSessionId === undefined || cockpitSessionId === null
      ? null
      : (s.sessions.byId[cockpitSessionId] ?? null),
  );
  const dismissForkTree = () => {
    setUserClosedTree(true);
    setTreeEntries([]);
  };
  const runFork = (entryId: string) => {
    void forkSessionHistory(
      { rpcSessionId: sessionId, entryId, isCurrent: beginSessionChange() },
      {
        flushSessionTiming,
        forkAndPublish: (request) => forkAndPublishSessionHistory({ dispatch, ...request }),
        setActiveSessionPath,
        reportError: (error) => {
          dispatch(
            sessionError({ sessionId, message: formatError(error, "fork session history") }),
          );
        },
      },
    );
    dismissForkTree();
  };
  const forkConfirmation = usePiForkConfirmation({
    ...{ rpcSessionId: sessionId, cockpitSessionId, transcript: durableSessionPath },
    connection: sessionState?.connectionGeneration,
    onFork: runFork,
  });

  const resolveFileReference = useMemo(
    () =>
      createPiMarkdownFileReferenceResolver([
        cockpitTaskArtifacts?.cockpitChecklistPath,
        cockpitTaskArtifacts?.cockpitTracePath,
        cockpitTaskArtifacts?.cockpitFrictionPath,
        cockpitTaskArtifacts?.cockpitPlanPath,
        cockpitTaskArtifacts?.cockpitTechSpecPath,
        cockpitTaskArtifacts?.cockpitReviewPath,
      ]),
    [cockpitTaskArtifacts],
  );
  const handleActivityMarkdownLinkClick = useCallback(
    (rawHref: string | undefined) => void openSessionActivityLink(dispatch, workspaceRoot, rawHref),
    [dispatch, workspaceRoot],
  );

  useEffect(
    () =>
      refreshActivityReferences(
        dispatch,
        sessionId,
        durableSessionPath,
        isActive,
        isRunning || isCompacting,
      ),
    [
      dispatch,
      durableSessionPath,
      isActive,
      isCompacting,
      isRunning,
      refreshActivityReferences,
      sessionId,
    ],
  );

  const { canHydrateCompactEntry, handleHydrateCompactEntry, handleReleaseCompactEntry } =
    usePiActivityHydration(sessionId, activityLog, durableSessionPath);

  useEffect(() => {
    if (focusCounter && focusCounter > 0) {
      inputRef.current?.focus();
    }
  }, [focusCounter]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [userClosedResumePicker, userClosedTree, thinkingPickerTarget]);

  useEffect(
    () => nameInitialization.updateDefault(defaultSessionName),
    [defaultSessionName, nameInitialization],
  );

  const setConfirmedSessionName = useCallback(
    (name: string | null) => {
      nameInitialization.confirm(name, (error) => {
        dispatch(
          sessionError({
            sessionId,
            message: formatError(error, "initialize AI session name"),
            quiet: false,
          }),
        );
      });
    },
    [dispatch, nameInitialization, sessionId],
  );

  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Clear saved picker intent on identity/model/connection changes, including A→B→A, so stale capability replies cannot revive it.
    setThinkingPickerTarget(null);
  }, [sessionId, currentModel, isConnected, activeSessionPath]);

  const rpcSetters = useMemo(
    (): PiRpcEventSetters => ({
      ...sessionStatusEvents(dispatch, sessionId),
      setAvailableModels: modelPicker.acceptSnapshot,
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
      prepareSessionNameChange: nameInitialization.prepareChange,
      inputRef,
    }),
    [
      dispatch,
      modelPicker,
      nameInitialization,
      refreshThinkingCapabilities,
      sessionId,
      setConfirmedSessionName,
      setInputText,
    ],
  );

  usePiRpcEvents(
    sessionId,
    cockpitSessionId ?? null,
    dispatch,
    rpcSetters,
    workspaceRoot,
    cockpitSessionId == null ? undefined : onResponseListenerReady,
    compactionRequests,
  );

  useEffect(() => {
    if (!isActive || !isConnected || settingsData !== null) return;
    void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
  }, [isActive, isConnected, sessionId, settingsData]);

  const activityScroll = useActivityAutoScroll({
    activityVersion: activityLog,
    enabled: isActive && transcriptDocked,
    showLatest,
  });

  useLayoutEffect(() => {
    const textarea = inputRef.current;
    const panel = panelRef.current;
    if (!isActive || !textarea || !panel) return;
    let measuredWidth = 0;
    let measuredHeight = 0;
    const resizeInput = () => {
      const { clientWidth: width, clientHeight: height } = panel;
      if (width === 0 || height === 0) {
        measuredWidth = measuredHeight = 0;
        return;
      }
      if (width === measuredWidth && height === measuredHeight) return;
      measuredWidth = width;
      measuredHeight = height;
      const maxHeight = Math.max(32, Math.floor(height * 0.5));
      textarea.style.height = "0px";
      const contentHeight = textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
      textarea.style.height = `${Math.max(32, Math.min(contentHeight, maxHeight))}px`;
      textarea.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
    };
    resizeInput();
    const observer = new ResizeObserver(resizeInput);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [inputText, isActive]);

  const openInputUi = useCallback(
    (target: "settings" | "model-picker") => {
      if (target === "settings") dispatch(appSettingsOpened("pi"));
      else modelPicker.open();
    },
    [dispatch, modelPicker],
  );

  const {
    handleSend,
    transcriptReplies,
    handleKeyDown,
    handlePaste,
    handleRemoveImageAttachment,
    hasUnsentAttachments,
    inputBarState,
  } = usePiHarnessInputController({
    sessionId,
    attachmentIdentity,
    dropEnabled: isActive && !isCompacting,
    transcriptActive: isActive,
    inputText,
    setInputText,
    inputRef,
    isRunning,
    isRecoveringConnection: Boolean(sessionStatusSnapshot.connectionRecovery),
    session: sessionState,
    canSend: isConnected,
    isCompacting,
    compactionRequests,
    setIsCompacting,
    setCompactionLabel,
    dispatch,
    autocomplete: ac,
    promptHistoryEntries,
    onRename: onCommandRename ?? onRename,
    onOpenUi: openInputUi,
    onPromptSubmit: activityScroll.resumeActivityFollow,
    onAuthCommand: setAuthDialogRequest,
  });

  const openForm = useOpenFormDraft(sessionId, questionnaireDrafts);
  const takeWaitingMessage = useReportUnsentInput(sessionId, {
    inputText,
    composer: inputBarState,
    openForm,
  });

  useLayoutEffect(
    () =>
      registerCloseInputCheck?.(() =>
        Boolean(inputRef.current?.value || inputText || hasUnsentAttachments() || openForm),
      ),
    [hasUnsentAttachments, inputText, openForm, registerCloseInputCheck],
  );

  const handleAnswer = useCallback(
    (value: string) => {
      if (!activeQuestion) return;
      dispatch(questionAnswered({ sessionId, id: activeQuestion.id }));
      void piRpcSendAnswer(sessionId, activeQuestion.id, value);
    },
    [dispatch, activeQuestion, sessionId],
  );

  const banners = isActive && (
    <>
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
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onKeyDown={(e) => {
                  if (e.key === "Escape") return;
                  if (e.key === "Enter") handleAnswer((e.target as HTMLInputElement).value);
                }}
              />
            )}
          </div>
        </div>
      )}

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

      {isCompacting && (
        <div className="pi-compaction-banner" role="status" aria-live="polite">
          {compactionLabel ?? "Auto-compacting..."}
        </div>
      )}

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
    </>
  );
  const transcript = showTranscript && (
    <MessageLikesContext value={messageLikes}>
      <PiHarnessTranscript
        visible={isActive}
        status={transcriptStatus}
        hasModels={modelChoices.models.length > 0}
        scroll={activityScroll}
        dismissedQuestions={dismissedQuestions}
        onDismissQuestion={dismissQuestionnaire}
        feed={{
          copyAssistantReply,
          onInspectMessage: handleInspectMessage,
          onInspectTool: handleInspectTool,
          activityLog,
          isRunning: transcriptIsRunning,
          hideThinking: settingsData?.hideThinking as boolean | undefined,
          onOpenMarkdownLink: handleActivityMarkdownLinkClick,
          resolveFileReference,
          ...transcriptReplies,
          onHydrateCompactEntry: handleHydrateCompactEntry,
          onReleaseCompactEntry: handleReleaseCompactEntry,
          canHydrateCompactEntry,
          questionnaireDrafts,
          queuedQuestionnaireKey: inputBarState.queue.entry?.questionnaireAnswerKey,
          queuedQuickReplyKey: inputBarState.queue.entry?.quickReplyKey,
          onQuestionnaireDraftChange,
          onClearQuestionnaireDraft,
        }}
      />
    </MessageLikesContext>
  );

  const controls = isActive && (
    <>
      <PiHarnessStatusBar
        status={status}
        waitingForModel={isActive && sessionStatusSnapshot.waitingForModel}
        connectionRecovery={sessionStatusSnapshot.connectionRecovery}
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
        onOpenModelPicker={() => isConnected && modelPicker.open()}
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
        endedNotice={endedNotice}
        isRunning={isRunning}
        isCompacting={isCompacting}
        showAutocomplete={showAutocomplete}
        autocompleteItems={autocompleteItems}
        autocompleteIdx={autocompleteIdx}
        {...inputBarState}
        onInputChange={setInputText}
        onSelect={(event) => {
          if (event.currentTarget === inputRef.current) captureSelection(event.currentTarget);
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onSend={() => handleSend()}
        onSteer={() => handleSend(undefined, "steer")}
        onRemoveImageAttachment={handleRemoveImageAttachment}
      />

      {authDialogRequest ? (
        <PiAuthDialog
          mode={authDialogRequest.mode}
          providerRef={authDialogRequest.providerRef}
          onClose={() => setAuthDialogRequest(null)}
          onComplete={(message) =>
            refreshAfterSessionAuth(dispatch, sessionId, currentModel, message)
          }
        />
      ) : null}

      {modelChoices.open && (
        <ModelPickerModal
          models={modelChoices.models}
          sessionId={sessionId}
          loading={modelChoices.loading}
          cached={modelChoices.cached}
          warning={modelChoices.warning}
          onRefresh={modelPicker.refresh}
          onClose={() => {
            modelPicker.close();
            inputRef.current?.focus();
          }}
        />
      )}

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
            const resume = startPanelResume({
              dispatch,
              sessionId,
              cockpitSessionId,
              session: item as PiResumeSessionSummary,
              workspace: workspaceSummary ?? null,
              aiSessionDefaults,
              isRestoringSession,
              beginChange: beginSessionChange,
              setActiveSessionPath,
            });
            if (!resume) return;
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

      {showTree && (
        <SessionTreeModal
          entries={treeEntries}
          onBranch={forkConfirmation.request}
          onClose={() => forkConfirmation.isPending() || setUserClosedTree(true)}
        />
      )}
      {forkConfirmation.pending && (
        <PiForkConfirmDialog
          kind={forkConfirmation.pending.kind}
          onCancel={forkConfirmation.cancel}
          onConfirm={forkConfirmation.confirm}
        />
      )}
    </>
  );

  return (
    <div
      className={isActive ? "pi-panel" : "pi-panel pi-panel-inactive"}
      ref={panelRef}
      aria-hidden={isActive ? undefined : true}
    >
      {!isActive && (
        <div className="pi-session-inactive-placeholder">Inactive AI session paused</div>
      )}
      {banners}
      {transcript}
      <WatcherWaitingNotice
        active={isActive}
        sessionId={sessionId}
        openForm={openForm}
        drafts={questionnaireDrafts}
        onClearDraft={onClearQuestionnaireDraft}
        onTake={takeWaitingMessage}
        onOpenMarkdownLink={handleActivityMarkdownLinkClick}
      />
      {controls}
    </div>
  );
}
