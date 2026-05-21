import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type UnlistenFn } from "@tauri-apps/api/event";

// ── Types ──

import type { AvailableModel, QuestionParams, TreeEntry } from "../types/piRpc";

// ── Lib utilities ──

import { truncateJson, isDiffContent, formatToolInput } from "../lib/pi";
import { routePiCommand } from "../lib/pi";
import type { PiCommandAction } from "../lib/pi";
import { inferLanguage } from "../parsers";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import { piRpcSendInput, piRpcSendAnswer, piRpcSendAbort, piRpcSendRaw } from "../services/piRpc";
import {
  sessionError,
  turnAborted,
  questionAnswered,
  userInputSent,
  clearActivity,
} from "../store/slices/piRpcSlice";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

import { formatRelativeTime } from "../lib/format";

// ── Extracted sub-components ──

import { ActivityEntry } from "../components/PiActivityEntry";
import { DiffRenderer } from "../components/PiDiffRenderer";
import { EditDiffViewer } from "../components/PiEditDiffViewer";
import Editor from "@monaco-editor/react";
import { SelectPickerModal } from "../components/PiSelectPickerModal";
import { ModelPickerModal } from "../components/PiModelPickerModal";
import { SessionTreeModal } from "../components/PiSessionTreeModal";
import { SettingsModal } from "../components/PiSettingsModal";

// ── Hooks ──

import { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import { usePiAutocomplete } from "../hooks/usePiAutocomplete";

// ── Main component ──

interface PiHarnessPanelProps {
  sessionId: string;
  focusCounter?: number;
  onRename?: (name: string) => void;
}

/** Return explicit static CSS class for autocomplete source badge (no template literals). */
function acSourceClass(source: string): string {
  switch (source) {
    case "extension":
      return "pi-ac-source-extension";
    case "prompt":
      return "pi-ac-source-prompt";
    case "skill":
      return "pi-ac-source-skill";
    case "claude-command":
      return "pi-ac-source-claude-command";
    default:
      return "pi-ac-source-builtin";
  }
}

/**
 * Pi Harness Panel — displays live pi agent activity in a structured feed
 * with an input bar for sending messages to the pi session.
 *
 * A14-compliant: harness events write data only; UI visibility is derived
 * from data presence or user gestures. Tauri transport lives in services.
 */
export function PiHarnessPanel({ sessionId, focusCounter, onRename }: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const [inputText, setInputText] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef<HTMLDivElement | null>(null);
  const unlistenersRef = useRef<UnlistenFn[]>([]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // ── Session-scoped data state (written by harness events only) ──
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [contextPct, setContextPct] = useState<number>(0);
  const [sessionCost, setSessionCost] = useState<number>(0);
  const [isCompacting, setIsCompacting] = useState(false);
  const [resumeSessions, setResumeSessions] = useState<
    Array<{ id: string; path: string; label: string; timestamp: string }>
  >([]);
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
  const activityLog = useMemo(() => sessionState?.activityLog ?? [], [sessionState?.activityLog]);
  const error = sessionState?.error ?? null;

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
      inputRef,
    }),
    [],
  );
  usePiRpcEvents(sessionId, dispatch, rpcSetters, unlistenersRef);

  // ── Auto-scroll ──
  useEffect(() => {
    if (!autoScroll) return;
    const el = activityFeedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activityLog, autoScroll, isRunning]);

  const handleScroll = useCallback(() => {
    const el = activityFeedRef.current;
    if (!el) return;
    const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
    setAutoScroll(isAtBottom);
  }, []);

  // ── Execute a command action ──
  const executeAction = useCallback(
    (action: PiCommandAction | null) => {
      if (!action) return;
      switch (action.type) {
        case "rpc":
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "rpc+dispatch":
          dispatch(userInputSent({ sessionId, text: action.dispatchText }));
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "error":
          dispatch(sessionError({ sessionId, message: action.message }));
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
    [dispatch, sessionId, onRename],
  );

  // ── Send a message ──
  const handleSend = useCallback(
    (forceText?: string) => {
      const raw = forceText ?? inputText;
      if (!raw.trim() || isRunning) return;

      const text = raw.trim();
      setInputText("");

      // Try command routing first
      const action = routePiCommand(text, onRename);
      if (action && action.type !== "send-prompt") {
        executeAction(action);
        return;
      }

      // Send as regular prompt
      dispatch(userInputSent({ sessionId, text }));
      void piRpcSendInput(sessionId, text);
    },
    [dispatch, inputText, isRunning, sessionId, onRename, executeAction],
  );

  // ── Handle key events ──
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Autocomplete navigation
      if (ac.handleAutocompleteKeyDown(e, handleSend, setInputText)) return;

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
    [ac, handleSend, isRunning, sessionId, dispatch],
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

  // ── Streaming entry indices ──
  const lastTextIdx = useMemo(() => {
    for (let i = activityLog.length - 1; i >= 0; i--) {
      if (activityLog[i].type === "text") return i;
    }
    return -1;
  }, [activityLog]);
  const lastThinkingIdx = useMemo(() => {
    for (let i = activityLog.length - 1; i >= 0; i--) {
      if (activityLog[i].type === "thinking") return i;
    }
    return -1;
  }, [activityLog]);

  return (
    <div className="pi-panel">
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

      {/* Error banner */}
      {error && (
        <div className="pi-error-banner">
          <span>⚠️ {error}</span>
        </div>
      )}

      {/* Activity feed */}
      <div className="pi-activity-feed" ref={activityFeedRef} onScroll={handleScroll}>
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
        {(() => {
          const rendered: React.ReactNode[] = [];
          const skip = new Set<number>();
          // Collapse entries older than 20 steps (except user messages)
          // Count total non-user entries first
          let totalSteps = 0;
          for (const e of activityLog) {
            if (e.type !== "user-input") totalSteps++;
          }
          let stepCount = 0;
          for (let i = 0; i < activityLog.length; i++) {
            if (skip.has(i)) continue;
            const entry = activityLog[i];
            if (entry.type === "tool-use" && "id" in entry) {
              const tu = entry as PiRpcActivityEntry & {
                id: string;
                name: string;
                input: unknown;
                editDiff?: string;
              };
              const resultIdx = activityLog.findIndex(
                (e, j) =>
                  j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
              );
              if (resultIdx !== -1) {
                skip.add(resultIdx);
                const tr = activityLog[resultIdx] as PiRpcActivityEntry & {
                  content: string;
                  isError: boolean;
                };
                const isDiff = isDiffContent(tr.content);
                const isEditTool = tu.name === "edit";
                const isWriteTool = tu.name === "write";
                const editDiffRaw = tu.editDiff as string | undefined;
                rendered.push(
                  <details
                    key={i}
                    className="pi-entry-collapsible"
                    open={isEditTool || isWriteTool}
                  >
                    <summary className="pi-entry-summary">
                      <span>🔧</span> <strong>{tu.name}:</strong>{" "}
                      <span className="dimmed">
                        {formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80)}
                      </span>
                    </summary>
                    <div className="pi-entry-body">
                      {isWriteTool && tu.input ? (
                        <Editor
                          height={Math.min(
                            400,
                            Math.max(
                              100,
                              (
                                ((tu.input as Record<string, unknown>).content as string) || ""
                              ).split("\n").length * 18,
                            ),
                          )}
                          defaultLanguage={inferLanguage(
                            ((tu.input as Record<string, unknown>).file_path as string) ??
                              ((tu.input as Record<string, unknown>).path as string) ??
                              "",
                          )}
                          value={((tu.input as Record<string, unknown>).content as string) || ""}
                          theme="vs-dark"
                          onMount={(editor) => {
                            const domNode = editor.getDomNode();
                            if (!domNode) return;
                            const onWheel = (e: WheelEvent) => {
                              if (editor.hasWidgetFocus()) {
                                e.preventDefault();
                                e.stopPropagation();
                                const target = editor.getScrollTop() + e.deltaY;
                                editor.setScrollTop(target);
                              }
                            };
                            const onKeyDown = (e: KeyboardEvent) => {
                              if (e.key === "Escape" && editor.hasWidgetFocus()) {
                                (domNode.querySelector("textarea") as HTMLElement)?.blur();
                              }
                            };
                            domNode.addEventListener("wheel", onWheel, { passive: false });
                            domNode.addEventListener("keydown", onKeyDown);
                          }}
                          options={{
                            readOnly: true,
                            minimap: { enabled: false },
                            scrollbar: {
                              verticalScrollbarSize: 6,
                              horizontalScrollbarSize: 6,
                              useShadows: false,
                              handleMouseWheel: false,
                            },
                            overviewRulerLanes: 0,
                            hideCursorInOverviewRuler: true,
                            fontSize: 12,
                            lineNumbers: "off",
                            folding: false,
                            automaticLayout: true,
                            scrollBeyondLastLine: false,
                          }}
                        />
                      ) : editDiffRaw ? (
                        <EditDiffViewer diffText={editDiffRaw} filePath="" />
                      ) : isDiff ? (
                        <DiffRenderer content={tr.content} />
                      ) : (
                        <pre className="pi-entry-pre">{tr.content}</pre>
                      )}
                    </div>
                  </details>,
                );
                continue;
              }
              // Tool is pending (no result yet)
              // Derive isPendingTool from resultIdx === -1 check below
            }
            if (entry.type === "thinking" && settingsData?.hideThinking) continue;
            const isStreaming =
              isRunning &&
              ((entry.type === "text" && i === lastTextIdx) ||
                (entry.type === "thinking" && i === lastThinkingIdx));
            // Increment step counter for non-user entries
            const isUser = entry.type === "user-input";
            if (!isUser) stepCount++;
            // Collapse entries older than 20 steps (except user messages and streaming)
            const collapse =
              !isUser && totalSteps > 50 && stepCount <= totalSteps - 50 && !isStreaming;
            // Check if this tool-use entry has no matching result (pending)
            const isPendingTool =
              entry.type === "tool-use" &&
              "id" in entry &&
              !activityLog.some(
                (e, j) => j > i && e.type === "tool-result" && e.toolUseId === entry.id,
              );
            rendered.push(
              <ActivityEntry
                key={i}
                entry={entry}
                isStreaming={isStreaming}
                collapsed={collapse}
                isPendingTool={isPendingTool}
              />,
            );
          }
          return rendered;
        })()}
      </div>

      {/* Input bar */}
      <div className="pi-status-bar">
        <span className={`pi-status-dot ${isCompacting ? "running" : status}`} />
        <span className="pi-status-text">{isCompacting ? "compacting..." : status}</span>
        <span className="pi-status-spacer" />
        {currentModel && (
          <span
            className="pi-current-model"
            title="Click to change model"
            onClick={() => {
              setUserClosedModelPicker(false);
              void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
            }}
          >
            {currentModel}
          </span>
        )}
        <span className="pi-context-bar">
          <span className="pi-context-fill" style={{ width: `${Math.min(contextPct, 100)}%` }} />
        </span>
        <span className="pi-status-info">{Math.round(contextPct)}%</span>
        <span className="pi-status-info">${sessionCost.toFixed(2)}</span>
      </div>
      <div className="pi-input-bar">
        {showAutocomplete && autocompleteItems.length > 0 && (
          <div className="pi-autocomplete" ref={acRef}>
            {autocompleteItems.map((item, i) => (
              <div
                key={item.name}
                className={`pi-autocomplete-item${i === autocompleteIdx ? " pi-autocomplete-selected" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setInputText(`/${item.name} `);
                  // autocomplete hook manages showAutocomplete via handleAutocompleteKeyDown
                }}
              >
                <span className={`pi-ac-source ${acSourceClass(item.source)}`}>
                  {(item.source || "builtin").charAt(0).toUpperCase()}
                </span>
                <span className="pi-autocomplete-name">/{item.name}</span>
                {item.description && (
                  <span className="pi-autocomplete-desc">{item.description}</span>
                )}
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="pi-input-textarea"
          placeholder={!isConnected ? "Connecting..." : "Type a message for pi..."}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!isConnected}
          rows={2}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-gramm="false"
          data-gramm_editor="false"
        />
        <button
          className="secondary-button"
          onClick={() => handleSend()}
          disabled={!isConnected || isRunning || !inputText.trim()}
        >
          Send
        </button>
      </div>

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
            dispatch(clearActivity(sessionId));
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
