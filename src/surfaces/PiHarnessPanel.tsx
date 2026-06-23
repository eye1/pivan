import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

// ── Types ──

import type { AvailableModel, QuestionParams, TreeEntry } from "../types/piRpc";

// ── Lib utilities ──

import { routePiCommand } from "../lib/pi";
import type { PiCommandAction } from "../lib/pi";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  piRpcHydrateActivityEntry,
  piRpcLoadSessionActivity,
  piRpcSendInput,
  piRpcSendAnswer,
  piRpcSendAbort,
  piRpcSendRaw,
} from "../services/piRpc";
import {
  sessionError,
  turnAborted,
  turnRunning,
  questionAnswered,
  userInputSent,
  clearActivity,
  clearError,
  activityLoaded,
  activityHydrateRefsRestored,
  compactHydrationFailed,
  compactHydrationStarted,
  compactHydrationSucceeded,
} from "../store/slices/piRpcSlice";

import { formatError, formatRelativeTime } from "../lib/format";
import { deriveResumedCockpitStateFromPiActivity } from "../lib/cockpitResume";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import { resolveMarkdownLinkTarget } from "../lib/markdownLinks";
import { diffRecordsUpserted } from "../store/slices/diffRecordsSlice";
import { sessionActivityLoaded } from "../store/slices/harnessSlice";
import { sessionCleared } from "../store/slices/sessionsSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { processTaskActivatedForLivePiRpcSession } from "../store/thunks/harnessThunks";
import { openFile } from "../store/thunks/tabsThunks";

// ── Extracted sub-components ──

import { SelectPickerModal } from "../components/PiSelectPickerModal";
import { ModelPickerModal } from "../components/PiModelPickerModal";
import { SessionTreeModal } from "../components/PiSessionTreeModal";
import { SettingsModal } from "../components/PiSettingsModal";

// ── Hooks ──

import { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import { usePiAutocomplete } from "../hooks/usePiAutocomplete";
import { useActivityAutoScroll } from "../hooks/useActivityAutoScroll";
import { selectPiRpcActivityLogForSession } from "../store/selectors/piRpcSelectors";
import { ActivityFeed } from "../components/ActivityFeed";
import { PiHarnessInputBar } from "../components/PiHarnessInputBar";
import { PiHarnessStatusBar } from "../components/PiHarnessStatusBar";

// ── Main component ──

interface PiHarnessPanelProps {
  sessionId: string;
  cockpitSessionId?: number | null;
  focusCounter?: number;
  onRename?: (name: string) => void;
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
}: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const [inputText, setInputText] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCockpitPromptRef = useRef<string | null>(null);
  const lastSentInputRef = useRef<string | null>(null);
  const wasRunningOrCompactingRef = useRef(false);

  // ── Session-scoped data state (written by Pi RPC events only) ──
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [contextPct, setContextPct] = useState<number>(0);
  const [sessionCost, setSessionCost] = useState<number>(0);
  const [turnCount, setTurnCount] = useState<number>(0);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactionLabel, setCompactionLabel] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<
    Array<{ id: string; path: string; label: string; timestamp: string }>
  >([]);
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
  const [userClosedSettings, setUserClosedSettings] = useState(false);
  const [userRequestedSettings, setUserRequestedSettings] = useState(false);
  const [questionDismissed, setQuestionDismissed] = useState(false);

  const showModelPicker = availableModels.length > 0 && !userClosedModelPicker;
  const showResumePicker = resumeSessions.length > 0 && !userClosedResumePicker;
  const showTree = treeEntries.length > 0 && !userClosedTree;
  const showSettings = settingsData !== null && userRequestedSettings && !userClosedSettings;

  // ── Autocomplete hook (extracted from inline state) ──
  const ac = usePiAutocomplete(
    inputText,
    allCommands,
    settingsData?.enableSkillCommands as boolean | undefined,
  );
  const { showAutocomplete, autocompleteItems, autocompleteIdx, acRef } = ac;

  // ── Question select: derive picker from Redux (no bridging useEffect) ──
  const activeQuestion = useAppSelector((s: RootState) =>
    sessionId ? (s.piRpc.sessions[sessionId]?.activeQuestion ?? null) : null,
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
    sessionId ? s.piRpc.sessions[sessionId] : null,
  );
  const isRunning = sessionState?.isRunning ?? false;
  const isConnected = sessionState?.isConnected ?? false;
  const status = sessionState?.status ?? "disconnected";
  const durableSessionPath = sessionState?.activeSessionPath ?? activeSessionPath;
  const activityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, sessionId),
  );
  const error = sessionState?.error ?? null;
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const currentThinkingLevel =
    typeof settingsData?.thinkingLevel === "string" && settingsData.thinkingLevel.trim()
      ? settingsData.thinkingLevel.trim()
      : null;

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
        await dispatch(openFile({ path: target.path, source: "project" })).unwrap();
        dispatch(workspaceErrorSet(null));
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
    if (!durableSessionPath || isNowRunningOrCompacting || !wasRunningOrCompacting) return;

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
  }, [dispatch, durableSessionPath, isCompacting, isRunning, sessionId]);

  const handleHydrateCompactEntry = useCallback(
    (compactId: string) => {
      if (!sessionId) return;
      const compactEntry = activityLog.find(
        (entry): entry is Extract<(typeof activityLog)[number], { type: "compact" }> =>
          entry.type === "compact" && entry.id === compactId,
      );
      if (!compactEntry || !compactEntry.hydrateRef || compactEntry.hydrateStatus === "loading") {
        return;
      }
      if (compactEntry.hydratedEntry) return;

      dispatch(compactHydrationStarted({ sessionId, compactId }));
      void piRpcHydrateActivityEntry(compactEntry.hydrateRef, compactEntry.originalType)
        .then(({ entry }) => {
          dispatch(compactHydrationSucceeded({ sessionId, compactId, entry }));
          dispatch(workspaceErrorSet(null));
        })
        .catch((hydrateError: unknown) => {
          const message = formatError(hydrateError, "hydrate Pi activity entry");
          dispatch(compactHydrationFailed({ sessionId, compactId, error: message }));
        });
    },
    [activityLog, dispatch, sessionId],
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
  }, [userClosedModelPicker, userClosedResumePicker, userClosedTree, userClosedSettings]);

  // ── Tauri event listeners (hook delegates to services/piRpcEvents.ts) ──
  const rpcSetters = useMemo(
    (): PiRpcEventSetters => ({
      setCurrentModel,
      setContextPct,
      setSessionCost,
      setTurnCount,
      setAvailableModels: (models) => {
        setAvailableModels(models);
        setUserClosedModelPicker(false);
      },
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
      inputRef,
    }),
    [],
  );
  usePiRpcEvents(
    sessionId,
    cockpitSessionId ?? null,
    pendingCockpitPromptRef,
    dispatch,
    rpcSetters,
    workspaceRoot,
  );

  // Keep status-bar settings indicators fresh without opening the settings modal.
  useEffect(() => {
    if (!isConnected || settingsData !== null) return;
    void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
  }, [isConnected, sessionId, settingsData]);

  const {
    activityFeedRef,
    activityFeedContentRef,
    activityFeedBottomRef,
    handleScroll,
    handleActivityWheel,
    handleActivityPointerDown,
    handleActivityTouchStart,
    handleActivityTouchEnd,
    handleActivityKeyDown,
  } = useActivityAutoScroll({ activityVersion: activityLog, isRunning });

  useEffect(() => {
    const textarea = inputRef.current;
    const panel = panelRef.current;
    if (!textarea || !panel) return;
    const maxHeight = Math.max(32, Math.floor(panel.clientHeight * 0.5));
    textarea.style.height = "0px";
    const nextHeight = Math.min(textarea.scrollHeight, maxHeight);
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [inputText]);

  // ── Execute a command action ──
  const executeAction = useCallback(
    (action: PiCommandAction | null) => {
      if (!action) return;
      switch (action.type) {
        case "rpc":
          if (action.startCompacting) {
            setIsCompacting(true);
            setCompactionLabel("Compacting context...");
          }
          if (action.lockInput) dispatch(turnRunning(sessionId));
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "rpc+dispatch":
          dispatch(userInputSent({ sessionId, text: action.dispatchText }));
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "error":
          dispatch(sessionError({ sessionId, message: action.message, quiet: true }));
          break;
        case "rename":
          if (onRename) onRename(action.name);
          break;
        case "show-settings":
          setUserRequestedSettings(true);
          setUserClosedSettings(false);
          void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
          break;
        case "send-prompt":
          // Fall through: unknown /command → send as prompt
          break;
        case "ignore":
          break;
      }
    },
    [dispatch, sessionId, onRename, setIsCompacting, setCompactionLabel],
  );

  // ── Send a message ──
  const handleSend = useCallback(
    (forceText?: string) => {
      const raw = forceText ?? inputText;
      if (!raw.trim() || isRunning || isCompacting) return;

      const text = raw.trim();
      setInputText("");
      lastSentInputRef.current = text;

      // Try command routing first
      const action = routePiCommand(text, onRename);
      if (action && action.type !== "send-prompt") {
        executeAction(action);
        return;
      }

      // Send as regular prompt
      pendingCockpitPromptRef.current = text;
      dispatch(userInputSent({ sessionId, text }));
      dispatch(turnRunning(sessionId));
      void piRpcSendInput(sessionId, text);
    },
    [dispatch, inputText, isRunning, isCompacting, sessionId, onRename, executeAction],
  );

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; text?: string }>).detail;
      if (detail?.sessionId !== sessionId || !detail.text) return;
      handleSend(detail.text);
    };
    window.addEventListener("repohub-dev-bridge-send-pi-input", listener);
    return () => window.removeEventListener("repohub-dev-bridge-send-pi-input", listener);
  }, [handleSend, sessionId]);

  const handleQuestionnaireAnswers = useCallback(
    (message: string) => {
      const text = message.trim();
      if (!text || isRunning || isCompacting) return;
      pendingCockpitPromptRef.current = text;
      dispatch(userInputSent({ sessionId, text }));
      dispatch(turnRunning(sessionId));
      void piRpcSendInput(sessionId, text);
    },
    [dispatch, isCompacting, isRunning, sessionId],
  );

  // ── Handle key events ──
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Autocomplete navigation
      if (ac.handleAutocompleteKeyDown(e, handleSend, setInputText)) return;

      if (e.key === "ArrowUp" && inputText.trim() === "" && lastSentInputRef.current) {
        e.preventDefault();
        setInputText(lastSentInputRef.current);
        window.requestAnimationFrame(() => {
          const input = inputRef.current;
          if (!input) return;
          input.selectionStart = input.value.length;
          input.selectionEnd = input.value.length;
        });
        return;
      }
      if (e.key.toLowerCase() === "c" && e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = e.currentTarget as HTMLTextAreaElement;
        const hasInputSelection = target.selectionStart !== target.selectionEnd;
        const hasWindowSelection = Boolean(window.getSelection()?.toString());
        if (hasInputSelection || hasWindowSelection) return;
        e.preventDefault();
        if (isRunning || isCompacting) {
          void piRpcSendAbort(sessionId);
          dispatch(turnAborted(sessionId));
          return;
        }
        if (inputText.length > 0) setInputText("");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (isRunning) {
          void piRpcSendAbort(sessionId);
          dispatch(turnAborted(sessionId));
        }
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [ac, handleSend, inputText, isRunning, isCompacting, sessionId, dispatch],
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
                Connecting to pi session... Type a message below to begin.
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
            </div>
          )}
          <ActivityFeed
            activityLog={activityLog}
            isRunning={isRunning}
            hideThinking={settingsData?.hideThinking as boolean | undefined}
            onOpenMarkdownLink={handleActivityMarkdownLinkClick}
            onSubmitQuestionnaireAnswers={handleQuestionnaireAnswers}
            onHydrateCompactEntry={handleHydrateCompactEntry}
          />
          <div ref={activityFeedBottomRef} aria-hidden="true" />
        </div>
      </div>

      {/* Input bar */}
      <PiHarnessStatusBar
        status={status}
        isCompacting={isCompacting}
        compactionLabel={compactionLabel}
        currentModel={currentModel}
        currentThinkingLevel={currentThinkingLevel}
        contextPct={contextPct}
        turnCount={turnCount}
        sessionCost={sessionCost}
        onOpenModelPicker={() => {
          setUserClosedModelPicker(false);
          void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
        }}
        onOpenSettings={() => {
          setUserRequestedSettings(true);
          setUserClosedSettings(false);
          void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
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
        onInputChange={setInputText}
        onKeyDown={handleKeyDown}
        onSend={() => handleSend()}
      />

      {/* Model picker modal — visibility derived from data presence */}
      {showModelPicker && (
        <ModelPickerModal
          models={availableModels}
          sessionId={sessionId}
          onClose={() => {
            setUserClosedModelPicker(true);
          }}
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
            setActiveSessionPath(s.path);
            void piRpcLoadSessionActivity(s.path)
              .then(async (history) => {
                dispatch(
                  activityLoaded({
                    sessionId,
                    entries: history.entries,
                    sessionPath: history.sessionPath,
                  }),
                );
                if (cockpitSessionId !== null && cockpitSessionId !== undefined) {
                  const inferredTask = inferTaskForResumedPiSession({
                    workspace: workspaceSummary ?? null,
                    session: s,
                    entries: history.entries,
                  });
                  if (inferredTask) {
                    await dispatch(
                      processTaskActivatedForLivePiRpcSession({
                        sessionId: cockpitSessionId,
                        taskPath: inferredTask.taskPath,
                      }),
                    ).unwrap();
                  } else {
                    dispatch(sessionCleared(cockpitSessionId));
                  }

                  const resumed = deriveResumedCockpitStateFromPiActivity({
                    entries: history.entries,
                    sessionId: cockpitSessionId,
                    rpcSessionId: sessionId,
                    workspaceRoot,
                  });
                  dispatch(
                    sessionActivityLoaded({
                      sessionId: cockpitSessionId,
                      activity: resumed.activity,
                    }),
                  );
                  if (resumed.diffRecords.length > 0) {
                    dispatch(diffRecordsUpserted(resumed.diffRecords));
                  }
                }
              })
              .catch((error: unknown) => {
                console.warn("Failed to load Pi session activity", error);
              });
            void piRpcSendRaw(
              sessionId,
              JSON.stringify({ type: "resume_session", sessionPath: s.path }),
            );
            setUserClosedResumePicker(true);
            setResumeSessions([]);
          }}
          onClose={() => {
            setUserClosedResumePicker(true);
          }}
        />
      )}

      {/* Settings modal — visibility derived from data presence */}
      {showSettings && (
        <SettingsModal
          settings={settingsData!}
          sessionId={sessionId}
          onClose={() => {
            setUserClosedSettings(true);
            setUserRequestedSettings(false);
          }}
        />
      )}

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
          onClose={() => {
            setUserClosedTree(true);
          }}
        />
      )}
    </div>
  );
}
