import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ── Event payload types ──

interface PiRpcStatusPayload {
  sessionId: string;
  status?: string;
  message?: string;
}

interface PiRpcTextPayload {
  sessionId: string;
  delta: string;
}

interface PiRpcToolUsePayload {
  sessionId: string;
  id: string;
  name: string;
  input: unknown;
  editDiff?: string;
}

interface PiRpcToolResultPayload {
  sessionId: string;
  toolUseId: string;
  content: string;
  isError: boolean;
}

interface PiRpcQuestionPayload {
  sessionId: string;
  id: string;
  method: string;
  title?: string;
  options?: string[];
  message?: string;
}

interface PiRpcErrorPayload {
  sessionId: string;
  message: string;
}

interface PiRpcDonePayload {
  sessionId: string;
}

interface PiRpcResponsePayload {
  sessionId: string;
  command: string;
  data: unknown;
}

interface AvailableModel {
  provider: string;
  id: string;
  [key: string]: unknown;
}

interface QuestionParams {
  title?: string;
  options?: string[];
  message?: string;
}
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  piRpcSendInput,
  piRpcSendAnswer,
  piRpcSendAbort,
  piRpcSendRaw,
} from "../services/piRpc";
import {
  sessionConnected,
  sessionDisconnected,
  sessionError,
  turnRunning,
  turnIdle,
  turnAborted,
  textReceived,
  thinkingReceived,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  userInputSent,
  clearActivity,
} from "../store/slices/piRpcSlice";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

// ── All tool results are collapsed by default ──

// ── Memoized entry component ──
// Only re-renders when its specific entry changes (not on every delta for all entries).

const SafeLink: Components["a"] = ({ href, children, ...rest }) => {
  const url = String(href ?? "");
  if (url.startsWith("file://")) {
    return <span className="pi-safelink">{children}</span>;
  }
  return <a href={url} target="_blank" rel="noopener noreferrer" {...rest}>{children}</a>;
};

const markdownComponents: Components = { a: SafeLink };

interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  thinkingCollapsed?: boolean;
}

const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
  thinkingCollapsed,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-assistant">
          <summary className="pi-entry-summary">💬 Assistant</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );


    case "thinking":
      if (isStreaming) {
        return (
          <details open={!thinkingCollapsed} className="pi-entry-collapsible pi-entry-thinking">
            <summary className="pi-entry-summary">💭 Thinking</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      return (
        <details open={!thinkingCollapsed} className="pi-entry-collapsible pi-entry-thinking">
          <summary className="pi-entry-summary">💭 Thinking</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );

    case "tool-use": {
      // Tools that show editable diffs stay open; all others collapsed
      const isEditTool = entry.name === "edit" || entry.name === "write" || entry.name === "replace";
      // The actual diff comes through the paired tool-result, so just show a summary here
      if (isEditTool) {
        const raw = entry.input as Record<string, unknown> | undefined;
        const editsList = Array.isArray(raw?.edits) ? raw!.edits as Record<string, unknown>[] : raw?.edit ? [raw.edit as Record<string, unknown>] : null;
        const filePath = (raw?.file_path as string) ?? (raw?.path as string) ?? "";
        const editCount = editsList ? editsList.length : 0;
        return (
          <details className="pi-entry-collapsible" open>
            <summary className="pi-entry-summary">
              <span>🔧</span> <strong>{entry.name}</strong>
              {filePath && <span className="dimmed"> {filePath}</span>}
              {editCount > 0 && <span className="dimmed"> ({editCount} {editCount === 1 ? "edit" : "edits"})</span>}
            </summary>
          </details>
        );
      }
      return (
        <details className="pi-entry-collapsible">
          <summary className="pi-entry-summary">
            <span>🔧</span> <strong>{entry.name}</strong>{" "}
            <span className="dimmed">{truncateJson(entry.input, 100)}</span>
          </summary>
          <div className="pi-entry-body">
            <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
          </div>
        </details>
      );
    }

    case "tool-result": {
      const isDiff = isDiffContent(entry.content);
      // collapsedByDefault=true → no 'open' attr → collapsed
      // collapsedByDefault=false/undefined → 'open' attr present → expanded
      // All tool results are collapsed by default
      return (
        <details className="pi-entry-collapsible">
          <summary className="pi-entry-summary">
            🔧 Tool Result{isDiff ? " (diff)" : ""}
          </summary>
          <div className="pi-entry-body">
            {isDiff ? <DiffRenderer content={entry.content} /> : <pre className="pi-entry-pre">{entry.content}</pre>}
          </div>
        </details>
      );
    }

    case "question":
      return (
        <details open className="pi-entry-collapsible">
          <summary className="pi-entry-summary">🤖 Question</summary>
          <div className="pi-entry-body">{entry.label}</div>
        </details>
      );

    case "user-input":
      return (
        <div className="pi-entry pi-entry-user">
          <span className="pi-entry-icon">👤</span>
          <span className="pi-entry-body">{entry.text}</span>
        </div>
      );

    case "status":
      return (
        <div className="pi-entry pi-entry-status">
          <span className="pi-entry-body muted">{entry.status}</span>
        </div>
      );

    default:
      return null;
  }
});

// ── Diff line renderer ──

function SimpleDiff({ text }: { text: string }) {
  return (
    <pre className="pi-entry-pre pi-diff-pre">
      {text.split("\n").map((line, i) => {
        const m = line.charAt(0);
        let cls = "pi-dl";
        if (m === "+") cls += " pi-dl-add";
        else if (m === "-") cls += " pi-dl-del";
        else if (line.substring(1).trim() === "...") cls += " pi-dl-skip";
        else cls += " pi-dl-ctx";
        return <div key={i} className={cls}>{line}</div>;
      })}
    </pre>
  );
}

// ── Diff detection ──

function isDiffContent(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 2) return false;
  // Pi CLI format: +/- prefixed with line numbers
  const changed = lines.filter(l => /^[+-]\s*\d/.test(l));
  if (changed.length >= 1) return true;
  // Also detect unified diff (@@ hunks)
  const hunks = lines.filter(l => l.startsWith("@@"));
  if (hunks.length > 0) return true;
  return false;
}

function DiffRenderer({ content }: { content: string }) {
  const lines = content.split("\n");
  const isPiFormat = lines.some(l => /^[+\- ]\s*\d/.test(l));

  if (isPiFormat) {
    // Pi CLI format: "+N text" / "-N text" / " N text" / " ..."
    return (
      <pre className="pi-entry-pre pi-diff-pre">
        {lines.map((line, i) => {
          const marker = line.charAt(0);
          const rest = line.substring(1);
          let cls = "pi-dl";
          if (marker === "+") cls += " pi-dl-add";
          else if (marker === "-") cls += " pi-dl-del";
          else if (rest.trim() === "...") cls += " pi-dl-skip";
          else cls += " pi-dl-ctx";
          return <div key={i} className={cls}>{line}</div>;
        })}
      </pre>
    );
  }

  // Fallback: unified diff format (@@ hunks)
  return (
    <pre className="pi-entry-pre pi-diff-pre">
      {lines.map((line, i) => {
        let cls = "pi-dl";
        if (line.startsWith("@@")) cls += " pi-dl-hunk";
        else if (line.startsWith("+")) cls += " pi-dl-add";
        else if (line.startsWith("-")) cls += " pi-dl-del";
        else if (line.startsWith("---") || line.startsWith("+++")) cls += " pi-dl-header";
        else cls += " pi-dl-ctx";
        return <div key={i} className={cls}>{line}</div>;
      })}
    </pre>
  );
}

function truncateJson(val: unknown, maxLen = 80): string {
  const str = typeof val === "string" ? val : JSON.stringify(val);
  return str.length <= maxLen ? str : str.slice(0, maxLen) + "...";
}

// ── Generic filterable picker modal ──
// Used for any selection dialog (model picker, extension select, etc.)

function SelectPickerModal({
  title,
  items,
  filterPlaceholder,
  renderItem,
  filterMatch,
  onSelect,
  onClose,
}: {
  title: string;
  items: unknown[];
  filterPlaceholder: string;
  renderItem: (item: unknown, index: number) => React.ReactNode;
  filterMatch: (item: unknown, query: string) => boolean;
  onSelect: (item: unknown) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    setSelectedIndex(-1);
  }, [filter]);

  useEffect(() => {
    if (selectedIndex < 0 || !listRef.current) return;
    const el = listRef.current.children[selectedIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const filtered = filter.trim()
    ? items.filter((item) => filterMatch(item, filter.toLowerCase()))
    : items;

  const handleSelect = (item: unknown) => {
    onSelect(item);
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown" && filtered.length > 0) {
      e.preventDefault();
      setSelectedIndex(0);
      (listRef.current?.children[0] as HTMLElement)?.focus();
    }
  };

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    const idx = selectedIndex;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(idx + 1, filtered.length - 1);
      setSelectedIndex(next);
      (listRef.current?.children[next] as HTMLElement)?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (idx <= 0) {
        setSelectedIndex(-1);
        inputRef.current?.focus();
      } else {
        const prev = idx - 1;
        setSelectedIndex(prev);
        (listRef.current?.children[prev] as HTMLElement)?.focus();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (idx >= 0 && idx < filtered.length) {
        handleSelect(filtered[idx]);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card pi-select-picker" onClick={(e) => e.stopPropagation()}>
        <div className="hero-title modal-title">{title}</div>
        <input
          ref={inputRef}
          className="modal-input"
          type="text"
          placeholder={filterPlaceholder}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={handleInputKeyDown}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        <div className="pi-select-list" ref={listRef} onKeyDown={handleListKeyDown}>
          {filtered.length === 0 && (
            <div className="pi-placeholder-text" style={{ padding: "12px", textAlign: "center" }}>
              No matches for "{filter}"
            </div>
          )}
          {filtered.map((item, i) => (
            <button
              key={i}
              className={`pi-select-option${i === selectedIndex ? " pi-select-selected" : ""}`}
              tabIndex={i === selectedIndex ? 0 : -1}
              onClick={() => handleSelect(item)}
              onMouseEnter={() => setSelectedIndex(i)}
            >
              {renderItem(item, i)}
            </button>
          ))}
        </div>
        <div className="artifact-actions modal-actions">
          <span className="pi-filter-count">{filtered.length} of {items.length}</span>
          <button className="secondary-button compact-button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Model picker (uses generic SelectPickerModal) ──

function ModelPickerModal({
  models,
  sessionId,
  onClose,
}: {
  models: AvailableModel[];
  sessionId: string;
  onClose: () => void;
}) {
  return (
    <SelectPickerModal
      title="Select Model"
      items={models}
      filterPlaceholder="Filter models..."
      renderItem={(item) => {
        const m = item as AvailableModel;
        return <>{m.provider}/{m.id}</>;
      }}
      filterMatch={(item, q) => {
        const m = item as AvailableModel;
        return (
          m.id.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q) ||
          `${m.provider}/${m.id}`.toLowerCase().includes(q)
        );
      }}
      onSelect={(item) => {
        const m = item as AvailableModel;
        void piRpcSendRaw(
          sessionId,
          JSON.stringify({ type: "set_model", provider: m.provider, modelId: m.id }),
        );
      }}
      onClose={onClose}
    />
  );
}

// ── Session tree modal (hierarchical) ──

interface TreeEntry {
  id: string;
  parentId: string | null;
  type: string;
  role: string;
  text: string;
  timestamp?: string;
  isCurrent: boolean;
  isLeaf?: boolean;
  childCount?: number;
}

function buildTree(entries: TreeEntry[]): Array<TreeEntry & { depth: number; isLast: boolean }> {
  const result: Array<TreeEntry & { depth: number; isLast: boolean }> = [];
  const byParent: Record<string, TreeEntry[]> = {};
  const roots: TreeEntry[] = [];
  for (const e of entries) {
    if (e.parentId && entries.find((x) => x.id === e.parentId)) {
      (byParent[e.parentId] ??= []).push(e);
    } else {
      roots.push(e);
    }
  }
  for (const pid of Object.keys(byParent)) {
    const list = byParent[pid];
    list.forEach((e, i) => {
      (e as TreeEntry & { _isLastChild?: boolean })._isLastChild = i === list.length - 1;
    });
  }

  function walkChain(id: string, depth: number, prefixIsLast: boolean[]): void {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    const children = byParent[entry.id] ?? [];
    const isLast = (entry as TreeEntry & { _isLastChild?: boolean })._isLastChild ?? true;

    // Flatten linear chains: show at current depth if no branching here
    const hasBranching = children.length > 1;
    result.push({ ...entry, depth, isLast });

    if (children.length === 1) {
      // Linear — continue chain at same depth
      walkChain(children[0].id, depth, prefixIsLast);
    } else if (hasBranching) {
      // Branch point — each child starts a new indented branch
      for (const child of children) {
        walkChain(child.id, depth + 1, [...prefixIsLast, isLast]);
      }
    }
    // children.length === 0: leaf, nothing more
  }

  for (const root of roots) {
    walkChain(root.id, 0, []);
  }
  return result;
}

function SessionTreeModal({
  entries,
  onBranch,
  onClose,
}: {
  entries: TreeEntry[];
  onBranch: (entryId: string) => void;
  onClose: () => void;
}) {
  const tree = useMemo(() => buildTree(entries), [entries]);
  const items = useMemo(
    () =>
      tree.filter((e) => e.type === "message" && (e.role === "user" || e.role === "assistant")),
    [tree],
  );

  return (
    <SelectPickerModal
      title="Session Tree"
      items={items}
      filterPlaceholder="Filter entries..."
      renderItem={(item) => {
        const e = item as (typeof items)[0];
        const prefix = e.depth > 0 ? "  ".repeat(e.depth - 1) + (e.isLast ? "└ " : "├ ") : "";
        return (
          <span className="pi-tree-item" style={{ paddingLeft: `${e.depth * 16}px` }}>
            <span className="pi-tree-prefix">{prefix}</span>
            <span className={`pi-tree-icon pi-tree-icon-${e.role}`}>
              {e.role === "user" ? "👤" : "🤖"}
            </span>
            <span className="pi-tree-text">{e.text}</span>
            {e.isCurrent && <span className="pi-tree-current-label">‹ current</span>}
          </span>
        );
      }}
      filterMatch={(item, q) => {
        const e = item as (typeof items)[0];
        return e.text.toLowerCase().includes(q);
      }}
      onSelect={(item) => {
        const e = item as (typeof items)[0];
        if (!e.isCurrent && !e.isLeaf) onBranch(e.id);
      }}
      onClose={onClose}
    />
  );
}

// ── Settings modal ──

function SettingsModal({
  settings,
  sessionId,
  onClose,
}: {
  settings: Record<string, unknown>;
  sessionId: string;
  onClose: () => void;
}) {
  const toggleSetting = (key: string, currentValue: unknown) => {
    const newValue = typeof currentValue === "boolean" ? !currentValue : currentValue;
    void piRpcSendRaw(
      sessionId,
      JSON.stringify({ type: "set_setting", key, value: newValue }),
    );
  };

  const thinkingLevels = (settings.thinkingLevels as string[]) ?? ["off", "minimal", "low", "medium", "high", "xhigh"];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card pi-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="hero-title modal-title">Settings</div>
        <div className="pi-settings-list">
          {Object.entries(settings).map(([key, value]) => {
            if (key === "thinkingLevels") return null;
            const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
            if (typeof value === "boolean") {
              return (
                <label key={key} className="pi-setting-row">
                  <span className="pi-setting-label">{label}</span>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={() => toggleSetting(key, value)}
                  />
                </label>
              );
            }
            if (key === "thinkingLevel" && typeof value === "string") {
              return (
                <div key={key} className="pi-setting-row">
                  <span className="pi-setting-label">{label}</span>
                  <select
                    value={value}
                    onChange={(e) => toggleSetting(key, e.target.value)}
                    className="pi-setting-select"
                  >
                    {thinkingLevels.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
              );
            }
            return (
              <div key={key} className="pi-setting-row">
                <span className="pi-setting-label">{label}</span>
                <span className="pi-setting-value">{String(value)}</span>
              </div>
            );
          })}
        </div>
        <div className="artifact-actions modal-actions">
          <button className="secondary-button compact-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main component ──

interface PiHarnessPanelProps {
  sessionId: string;
  focusCounter?: number;
  onRename?: (name: string) => void;
}

/**
 * Pi Harness Panel — displays live pi agent activity in a structured feed
 * with an input bar for sending messages to the pi session.
 *
 * Uses React.memo on individual entries so only the active streaming entry
 * re-renders on each delta — old entries are frozen.
 */
export function PiHarnessPanel({ sessionId, focusCounter, onRename }: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const [inputText, setInputText] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef<HTMLDivElement | null>(null);
  const unlistenersRef = useRef<UnlistenFn[]>([]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // State for native model/command pickers
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [contextPct, setContextPct] = useState<number>(0);
  const [sessionCost, setSessionCost] = useState<number>(0);
  const [isCompacting, setIsCompacting] = useState(false);
  const [showCommandsList, setShowCommandsList] = useState(false);
  const [commandsList] = useState<string[]>([]);
  const [showResumePicker, setShowResumePicker] = useState(false);
  const [resumeSessions, setResumeSessions] = useState<Array<{ id: string; path: string; label: string; timestamp: string }>>([]);
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteItems, setAutocompleteItems] = useState<Array<{ name: string; description: string; source: string }>>([]);
  const [autocompleteIdx, setAutocompleteIdx] = useState(-1);
  const [allCommands, setAllCommands] = useState<Array<{ name: string; description: string; source: string }>>([]);
  const acRef = useRef<HTMLDivElement>(null);

  // Scroll autocomplete selection into view
  useEffect(() => {
    if (autocompleteIdx < 0 || !acRef.current) return;
    const el = acRef.current.children[autocompleteIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [autocompleteIdx]);



  // State for settings and tree
  const [showSettings, setShowSettings] = useState(false);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);
  const [showTree, setShowTree] = useState(false);
  const [treeEntries, setTreeEntries] = useState<TreeEntry[]>([]);

  // State for generic select picker (extension commands, etc.)
  const [selectPicker, setSelectPicker] = useState<{
    title: string;
    options: string[];
  } | null>(null);

  // Restore focus to input when pickers close
  const prevModelPicker = useRef(showModelPicker);
  const prevSelectPicker = useRef(selectPicker);
  useEffect(() => {
    if (prevModelPicker.current && !showModelPicker) {
      inputRef.current?.focus();
    }
    prevModelPicker.current = showModelPicker;
  }, [showModelPicker]);
  useEffect(() => {
    if (prevSelectPicker.current && !selectPicker) {
      inputRef.current?.focus();
    }
    prevSelectPicker.current = selectPicker;
  }, [selectPicker]);

  // Autocomplete filtering
  useEffect(() => {
    if (inputText.startsWith("/") && !inputText.includes(" ")) {
      const q = inputText.slice(1).toLowerCase();
      let matches = allCommands.filter((c) => c.name.toLowerCase().startsWith(q));
      // Filter out skills when disabled
      if (settingsData?.enableSkillCommands === false) {
        matches = matches.filter((c) => c.source !== "skill");
      }
      if (matches.length > 0) {
        setAutocompleteItems(matches);
        setAutocompleteIdx(-1);
        setShowAutocomplete(true);
      } else {
        setShowAutocomplete(false);
      }
    } else {
      setShowAutocomplete(false);
    }
  }, [inputText, allCommands, settingsData]);

  // Focus input when parent signals (new tab, window focus)
  useEffect(() => {
    if (focusCounter && focusCounter > 0) {
      inputRef.current?.focus();
    }
  }, [focusCounter]);

  // Select this session's state from redux
  const sessionState = useAppSelector((s: RootState) =>
    sessionId ? s.piRpc.sessions[sessionId] : null,
  );

  const isRunning = sessionState?.isRunning ?? false;
  const isConnected = sessionState?.isConnected ?? false;
  const status = sessionState?.status ?? "disconnected";

  const activityLog = sessionState?.activityLog ?? [];
  const activeQuestion = sessionState?.activeQuestion ?? null;
  const error = sessionState?.error ?? null;

  // When a select question arrives, open the generic picker modal
  useEffect(() => {
    if (activeQuestion?.method === "select") {
      const options = (activeQuestion.params as QuestionParams).options;
      if (options && options.length > 0) {
        setSelectPicker({ title: (activeQuestion.params as QuestionParams).title ?? "Select an option", options });
      }
    }
  }, [activeQuestion]);

  // Set up Tauri event listeners for this session on mount
  useEffect(() => {
    const sid = sessionId;
    const listeners: UnlistenFn[] = [];
    let cancelled = false;

    const setupListeners = async () => {
      listeners.push(
        await listen<PiRpcStatusPayload>("pi-rpc:status", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, status: st, message } = event.payload;
          if (eSid !== sid) return;
          if (st === "connected") {
            dispatch(sessionConnected(eSid));
          } else if (st === "disconnected") {
            dispatch(sessionDisconnected(eSid));
          } else if (st === "idle") {
            dispatch(turnIdle(eSid));
          } else if (message) {
            dispatch(sessionError({ sessionId: eSid, message }));
          }
        }),
      );

      listeners.push(
        await listen<PiRpcTextPayload>("pi-rpc:text", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, delta } = event.payload;
          if (eSid !== sid) return;
          dispatch(turnRunning(eSid));
          dispatch(textReceived({ sessionId: eSid, delta }));
        }),
      );

      listeners.push(
        await listen<PiRpcTextPayload>("pi-rpc:thinking", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, delta } = event.payload;
          if (eSid !== sid) return;
          dispatch(turnRunning(eSid));
          dispatch(thinkingReceived({ sessionId: eSid, delta }));
        }),
      );

      listeners.push(
        await listen<PiRpcToolUsePayload>(
          "pi-rpc:tool-use",
          (event) => {
            if (cancelled) return;
            const { sessionId: eSid, id, name, input, editDiff } = event.payload;
            if (eSid !== sid) return;
            dispatch(turnRunning(eSid));
            dispatch(toolUseStarted({ sessionId: eSid, id, name, input, editDiff }));
          },
        ),
      );

      listeners.push(
        await listen<PiRpcToolResultPayload>("pi-rpc:tool-result", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, toolUseId, content, isError } = event.payload;
          if (eSid !== sid) return;
          dispatch(
            toolUseEnded({ sessionId: eSid, toolUseId, content, isError: Boolean(isError) }),
          );
        }),
      );

      listeners.push(
        await listen<PiRpcQuestionPayload>("pi-rpc:question", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, id, method, title, options, message } = event.payload;
          if (eSid !== sid) return;
          dispatch(questionReceived({ sessionId: eSid, id, method, title, options, message }));
        }),
      );

      listeners.push(
        await listen<PiRpcDonePayload>("pi-rpc:done", (event) => {
          if (cancelled) return;
          const { sessionId: eSid } = event.payload;
          if (eSid !== sid) return;
          dispatch(turnIdle(eSid));
          // Refresh stats after each turn
          void piRpcSendRaw(eSid, JSON.stringify({ type: "get_state" }));
        }),
      );

      listeners.push(
        await listen<PiRpcResponsePayload>("pi-rpc:response", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, command, data } = event.payload;
          if (eSid !== sid) return;
          if (command === "get_state") {
            const stateData = data as { model?: { provider?: string; id?: string } | null; tokensUsed?: number; contextWindow?: number; cost?: number };
            if (stateData?.model?.provider && stateData?.model?.id) {
              setCurrentModel(`${stateData.model.provider}/${stateData.model.id}`);
            }
            if (typeof stateData?.cost === "number") setSessionCost(stateData.cost);
            const used = stateData?.tokensUsed ?? 0;
            const ctx = stateData?.contextWindow ?? 0;
            setContextPct(ctx > 0 ? Math.round((used / ctx) * 100) : 0);
          } else if (command === "set_model") {
            // Model was changed — extract from response data
            const modelData = data as { provider?: string; id?: string } | null;
            if (modelData?.provider && modelData?.id) {
              setCurrentModel(`${modelData.provider}/${modelData.id}`);
            }
          } else if (command === "get_available_models") {
            const modelsData = data as { models?: AvailableModel[] };
            if (modelsData?.models) {
              setAvailableModels(modelsData.models);
              setShowModelPicker(true);
            }
          } else if (command === "get_commands") {
            const cmdsData = data as {
              commands?: Array<{ name: string; description?: string; source?: string }>;
            };
            if (cmdsData?.commands) {
              setAllCommands(cmdsData.commands.map(c => ({ name: c.name, description: c.description ?? "", source: c.source ?? "" })));
            }
          } else if (command === "list_sessions") {
            const sList = data as { sessions?: Array<{ id: string; path: string; label: string; timestamp: string }> };
            if (sList?.sessions && sList.sessions.length > 0) {
              setResumeSessions(sList.sessions);
              setShowResumePicker(true);
            }
          } else if (command === "resume_session") {
            dispatch(clearActivity(sessionId));
            setInputText("");
          } else if (command === "get_settings") {
            const sData = data as { settings?: Record<string, unknown> };
            if (sData?.settings) {
              setSettingsData(sData.settings);
            }
          } else if (command === "set_setting") {
            const sData = data as { key?: string; value?: unknown };
            if (sData?.key) {
              setSettingsData((prev) => prev ? { ...prev, [sData.key!]: sData.value } : null);
              // Re-fetch commands — skill enable/disable affects available commands
              void piRpcSendRaw(sid, JSON.stringify({ type: "get_commands" }));
            }
          } else if (command === "get_session_tree") {
            const tData = data as { entries?: TreeEntry[] };
            if (tData?.entries && tData.entries.length > 0) {
              setTreeEntries(tData.entries);
              setShowTree(true);
            }
          } else if (command === "new_session") {
            dispatch(clearActivity(sessionId));
            setInputText("");
            inputRef.current?.focus();
          } else if (command === "clone") {
            dispatch(clearActivity(sessionId));
          } else if (command === "session_info") {
            const info = data as { model?: string; tokens?: number; cost?: number };
            dispatch(userInputSent({ sessionId, text: `/session: ${info.model ?? "?"} — ${info.tokens ?? 0} tok — $${(info.cost ?? 0).toFixed(4)}` }));
          } else if (command === "compact_status") {
            setIsCompacting(true);
          } else if (command === "compact") {
            setIsCompacting(false);
            void piRpcSendRaw(sid, JSON.stringify({ type: "get_state" }));
          }
        }),
      );

      listeners.push(
        await listen<PiRpcErrorPayload>("pi-rpc:error", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, message } = event.payload;
          if (eSid !== sid) return;
          setIsCompacting(false);
          dispatch(sessionError({ sessionId: eSid, message }));
        }),
      );

      if (!cancelled) {
        unlistenersRef.current = listeners;
        // Fetch state + commands now that listeners are ready
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_state" }));
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_commands" }));
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_settings" }));
      }
    };

    void setupListeners();

    return () => {
      cancelled = true;
      listeners.forEach((u) => u());
    };
  }, [sessionId, dispatch]);

  // Auto-scroll: trigger on content changes + when streaming completes (markdown re-render)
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

  // Send a message — route /commands to native handlers or structured RPC
  const handleSend = useCallback((forceText?: string) => {
    const raw = forceText ?? inputText;
    if (!raw.trim() || isRunning) return;

    const text = raw.trim();
    setInputText("");

    // Intercept / commands for native handling
    if (text.startsWith("/")) {
      const parts = text.slice(1).split(/\s+/);
      const cmd = parts[0].toLowerCase();

      if (cmd === "model") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
        return;
      }
      if (cmd === "help") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_commands" }));
        return;
      }
      if (cmd === "compact") {
        dispatch(userInputSent({ sessionId, text }));
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "compact" }));
        return;
      }
      if (cmd === "new" || cmd === "new-session") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "new_session" }));
        return;
      }
      if (cmd === "fork") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_session_tree" }));
        return;
      }
      if (cmd === "tree") {
        dispatch(sessionError({ sessionId, message: "/tree is not supported in GUI mode. Use /fork to browse and fork session entries." }));
        return;
      }
      if (cmd === "clone") {
        dispatch(sessionError({ sessionId, message: "/clone is only supported in CLI mode." }));
        return;
      }
      if (cmd === "resume") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "list_sessions" }));
        return;
      }
      if (cmd === "settings") {
        setShowSettings(true);
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
        return;
      }
      if (cmd === "reload") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "reload" }));
        return;
      }
      if (cmd === "session") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "session_info" }));
        return;
      }
      if (cmd === "name") {
        const newName = text.slice(5).trim();
        if (newName && onRename) onRename(newName);
        return;
      }
      if (cmd === "login" || cmd === "logout") {
        dispatch(sessionError({ sessionId, message: `/${cmd} is only supported in CLI mode. Manage auths via the terminal.` }));
        return;
      }
      // Unknown /commands: fall through to send as prompt — pi's prompt handler
      // processes extension commands, skills, and prompt templates natively.
    }

    // Send as a regular prompt (pi handles extension commands via prompt type)
    dispatch(userInputSent({ sessionId, text }));
    void piRpcSendInput(sessionId, text);
  }, [dispatch, inputText, isRunning, sessionId]);

  // Handle key events: Enter to send, ESC to send abort
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Autocomplete navigation
      if (showAutocomplete && autocompleteItems.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setAutocompleteIdx((prev) => Math.min(prev + 1, autocompleteItems.length - 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setAutocompleteIdx((prev) => (prev <= 0 ? -1 : prev - 1));
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          const sel = autocompleteIdx >= 0 ? autocompleteItems[autocompleteIdx].name : autocompleteItems[0].name;
          setShowAutocomplete(false);
          handleSend(`/${sel} `);
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          const sel = autocompleteIdx >= 0 ? autocompleteItems[autocompleteIdx].name : autocompleteItems[0].name;
          setInputText(`/${sel} `);
          setShowAutocomplete(false);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setShowAutocomplete(false);
          return;
        }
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
    [handleSend, isRunning, sessionId, showAutocomplete, autocompleteItems, autocompleteIdx],
  );

  // Answer a question
  const handleAnswer = useCallback(
    (value: string) => {
      if (!activeQuestion) return;
      dispatch(questionAnswered({ sessionId, id: activeQuestion.id }));
      void piRpcSendAnswer(sessionId, activeQuestion.id, value);
    },
    [dispatch, activeQuestion, sessionId],
  );

  // Determine which entries are streaming (last text/thinking while running)
  const lastTextIdx = (() => {
    for (let i = activityLog.length - 1; i >= 0; i--) {
      if (activityLog[i].type === "text") return i;
    }
    return -1;
  })();
  const lastThinkingIdx = (() => {
    for (let i = activityLog.length - 1; i >= 0; i--) {
      if (activityLog[i].type === "thinking") return i;
    }
    return -1;
  })();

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
                  if (e.key === "Escape") {
                    e.preventDefault();
                    return;
                  }
                  if (e.key === "Enter") {
                    handleAnswer((e.target as HTMLInputElement).value);
                  }
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Select method — use filterable picker modal */}
      {activeQuestion?.method === "select" && selectPicker && (
        <SelectPickerModal
          title={(activeQuestion.params as QuestionParams).title ?? "Select an option"}
          items={selectPicker.options}
          filterPlaceholder="Filter options..."
          renderItem={(item) => <>{item as string}</>}
          filterMatch={(item, q) => (item as string).toLowerCase().includes(q)}
          onSelect={(item) => handleAnswer(item as string)}
          onClose={() => setSelectPicker(null)}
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
          let thinkingCount = 0;
          // Find tool-use + tool-result pairs
          for (let i = 0; i < activityLog.length; i++) {
            if (skip.has(i)) continue;
            const entry = activityLog[i];
            if (entry.type === "tool-use" && "id" in entry) {
              const tu = entry as PiRpcActivityEntry & { id: string; name: string; input: unknown; editDiff?: string };
              // Look ahead for matching tool-result
              const resultIdx = activityLog.findIndex(
                (e, j) => j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
              );
              if (resultIdx !== -1) {
                skip.add(resultIdx);
                const tr = activityLog[resultIdx] as PiRpcActivityEntry & { content: string; isError: boolean };
                const isDiff = isDiffContent(tr.content);
                const isEditTool = tu.name === "edit";
                const isWriteTool = tu.name === "write";
                const editDiffRaw = tu.editDiff as string | undefined;
                rendered.push(
                  <details key={i} className="pi-entry-collapsible" open={isEditTool || isWriteTool}>
                    <summary className="pi-entry-summary">
                      <span>🔧</span> <strong>{tu.name}</strong>{" "}
                      <span className="dimmed">{truncateJson(tu.input, 100)}</span>
                    </summary>
                    <div className="pi-entry-body">
                      {isWriteTool && tu.input ? (
                        <pre className="pi-entry-pre pi-code-block">
                          <div className="pi-dl pi-dl-header">{(tu.input as Record<string,unknown>).file_path as string ?? (tu.input as Record<string,unknown>).path as string ?? ""}</div>
                          {(tu.input as Record<string,unknown>).content as string ?? (tu.input as Record<string,unknown>).text as string ?? JSON.stringify(tu.input, null, 2)}
                        </pre>
                      ) : editDiffRaw ? (
                        <SimpleDiff text={editDiffRaw} />
                      ) : isDiff ? (
                        <DiffRenderer content={tr.content} />
                      ) : (
                        <pre className="pi-entry-pre">{tr.content}</pre>
                      )}
                    </div>
                  </details>
                );
                continue;
              }
            }
            // Fall through: render unpaired entries normally
            // Skip thinking entries when hide thinking is enabled
            if (entry.type === "thinking" && settingsData?.hideThinking) continue;
            const isStreaming = isRunning && (
              (entry.type === "text" && i === lastTextIdx) ||
              (entry.type === "thinking" && i === lastThinkingIdx)
            );
            if (entry.type === "thinking") {
              thinkingCount++;
            }
            const collapse = entry.type === "thinking" && thinkingCount > 3 && !isStreaming;
            rendered.push(
              <ActivityEntry key={i} entry={entry} isStreaming={isStreaming} thinkingCollapsed={collapse} />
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
              void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
            }}
          >
            {currentModel}
          </span>
        )}
        <span className="pi-context-bar">
          <span className="pi-context-fill" style={{ width: `${Math.min(contextPct, 100)}%` }} />
        </span>
        <span className="pi-status-info">{contextPct}%</span>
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
                  setShowAutocomplete(false);
                }}
              >
                <span className="pi-autocomplete-name">/{item.name}</span>
                {item.description && <span className="pi-autocomplete-desc">{item.description}</span>}
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="pi-input-textarea"
          placeholder={
            !isConnected ? "Connecting..." : "Type a message for pi..."
          }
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

      {/* Model picker modal */}
      {showModelPicker && availableModels.length > 0 &&
        <ModelPickerModal
          models={availableModels}
          sessionId={sessionId}
          onClose={() => setShowModelPicker(false)}
        />
      }

      {/* Resume session picker */}
      {showResumePicker && resumeSessions.length > 0 &&
        <SelectPickerModal
          title="Resume Session"
          items={resumeSessions}
          filterPlaceholder="Filter sessions..."
          renderItem={(item) => {
            const s = item as typeof resumeSessions[0];
            return <><span className="pi-autocomplete-name">{s.label}</span><span className="dimmed" style={{marginLeft:8}}>{s.timestamp}</span></>;
          }}
          filterMatch={(item, q) => {
            const s = item as typeof resumeSessions[0];
            return s.label.toLowerCase().includes(q);
          }}
          onSelect={(item) => {
            const s = item as typeof resumeSessions[0];
            void piRpcSendRaw(sessionId, JSON.stringify({ type: "resume_session", sessionPath: s.path }));
            setShowResumePicker(false);
          }}
          onClose={() => setShowResumePicker(false)}
        />
      }

      {/* Commands list modal */}
      {showCommandsList && commandsList.length > 0 && (
        <div className="modal-backdrop" onClick={() => setShowCommandsList(false)}>
          <div className="modal-card pi-commands-list" onClick={(e) => e.stopPropagation()}>
            <div className="hero-title modal-title">Available Commands</div>
            <div className="pi-commands-items">
              {commandsList.map((line, i) => (
                <div key={i} className="pi-command-item">{line}</div>
              ))}
            </div>
            <div className="artifact-actions modal-actions">
              <button className="secondary-button compact-button" onClick={() => setShowCommandsList(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings modal */}
      {showSettings && settingsData && (
        <SettingsModal
          settings={settingsData}
          sessionId={sessionId}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Session tree modal */}
      {showTree && treeEntries.length > 0 &&
        <SessionTreeModal
          entries={treeEntries}
          onBranch={(entryId) => {
            dispatch(clearActivity(sessionId));
            void piRpcSendRaw(sessionId, JSON.stringify({ type: "session_branch", entryId }));
            setShowTree(false);
          }}
          onClose={() => setShowTree(false)}
        />
      }
    </div>
  );
}

