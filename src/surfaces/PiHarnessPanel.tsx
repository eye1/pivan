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
}

const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open className="pi-entry-collapsible">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      // If the completed text looks like a diff, render it with diff highlighting
      if (isDiffContent(entry.delta)) {
        return (
          <details open className="pi-entry-collapsible">
            <summary className="pi-entry-summary">💬 Assistant (diff)</summary>
            <div className="pi-entry-body"><DiffRenderer content={entry.delta} /></div>
          </details>
        );
      }
      return (
        <details open className="pi-entry-collapsible">
          <summary className="pi-entry-summary">💬 Assistant</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );

    case "thinking":
      if (isStreaming) {
        return (
          <details open className="pi-entry-collapsible">
            <summary className="pi-entry-summary">💭 Thinking</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      return (
        <details open className="pi-entry-collapsible">
          <summary className="pi-entry-summary">💭 Thinking</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );

    case "tool-use": {
      // Tools that show editable diffs stay open; all others collapsed
      const isEditTool = entry.name === "edit" || entry.name === "write" || entry.name === "replace";
      // For edit/write/replace tools, compute and show a diff
      let editDiff: string | null = null;
      if (isEditTool && entry.input) {
        // input is the tool call input, which has edits/oldText/newText structure
        const raw = entry.input as Record<string, unknown>;
        let editsList: Record<string, unknown>[] | null = null;
        if (Array.isArray(raw.edits)) editsList = raw.edits as Record<string, unknown>[];
        else if (raw.edit) editsList = [raw.edit as Record<string, unknown>];
        if (editsList) {
          const parts: string[] = [];
          for (const e of editsList) {
            if (e.oldText !== undefined && e.newText !== undefined) {
              parts.push(computeEditDiff(String(e.oldText), String(e.newText)));
            }
          }
          if (parts.length > 0) editDiff = parts.join("\n");
        }
      }
      return (
        <details className="pi-entry-collapsible" open={isEditTool}>
          <summary className="pi-entry-summary">
            <span>🔧</span> <strong>{entry.name}</strong>{" "}
            <span className="dimmed">{truncateJson(entry.input, 100)}</span>
          </summary>
          <div className="pi-entry-body">
            {editDiff ? <DiffRenderer content={editDiff} /> : <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>}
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

// ── Helper: truncation ──

// ── Compute a simple line diff from edit oldText/newText ──

function computeEditDiff(oldText: string, newText: string): string {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  // Simple approach: show a diff marker format that DiffRenderer can display
  const result: string[] = ["@@ -1," + oldLines.length + " +1," + newLines.length + " @@"];
  const maxLen = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < oldLines.length && i < newLines.length) {
      if (oldLines[i] === newLines[i]) {
        result.push(" " + oldLines[i]);
      } else {
        result.push("-" + oldLines[i]);
        result.push("+" + newLines[i]);
      }
    } else if (i < oldLines.length) {
      result.push("-" + oldLines[i]);
    } else {
      result.push("+" + newLines[i]);
    }
  }
  return result.join("\n");
}

// ── Diff detection — render unified diffs with syntax highlighting ──

function isDiffContent(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 3) return false;
  // Check for @@ hunk headers (unified diff)
  const hunks = lines.filter(l => l.startsWith("@@"));
  const added = lines.filter(l => l.startsWith("+") && !l.startsWith("+++"));
  const removed = lines.filter(l => l.startsWith("-") && !l.startsWith("---"));
  if (hunks.length > 0 && added.length >= 1 && removed.length >= 1) return true;
  // Also detect edit-style output with line numbers: " -123 old" / " +123 new"
  const lineNumPlus = lines.filter(l => /^\s*\+\s*\d/.test(l));
  const lineNumMinus = lines.filter(l => /^\s*-\s*\d/.test(l));
  if (lineNumPlus.length >= 1 && lineNumMinus.length >= 1) return true;
  return false;
}

function DiffRenderer({ content }: { content: string }) {
  const lines = content.split("\n");
  const nodes: React.ReactNode[] = [];
  let contextStart = -1;
  let oldLineNum = 1;
  let newLineNum = 1;

  const flushContext = (endIdx: number) => {
    if (contextStart >= 0 && endIdx > contextStart) {
      const count = endIdx - contextStart;
      // Don't bother collapsing tiny groups
      const showInline = count <= 3;
      const renderLine = (l: string, idx: number) => (
        <div key={"l" + idx} className="pi-diff-line">
          <span className="pi-diff-old-ln">{oldLineNum}</span>
          <span className="pi-diff-new-ln">{newLineNum}</span>
          <span className="pi-diff-text">{l}</span>
        </div>
      );
      if (showInline) {
        for (let j = contextStart; j < endIdx; j++) {
          nodes.push(renderLine(lines[j], j));
          oldLineNum++;
          newLineNum++;
        }
      } else {
        nodes.push(
          <details key={"ctx-" + contextStart} className="pi-diff-context-block">
            <summary className="pi-diff-context-summary">▸ {count} unchanged {count === 1 ? "line" : "lines"}</summary>
            <div className="pi-diff-context-body">
              {lines.slice(contextStart, endIdx).map((l, j) => renderLine(l, j))}
            </div>
          </details>
        );
        oldLineNum += count;
        newLineNum += count;
      }
    }
    contextStart = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("@@") || line.startsWith("---") || line.startsWith("+++") || line.startsWith("+") || line.startsWith("-") || line.startsWith("...")) {
      flushContext(i);

      if (line.startsWith("@@")) {
        // Parse @@ -A,B +C,D @@ to track line numbers
        const m = line.match(/@@\s*-(\d+)/);
        if (m) oldLineNum = parseInt(m[1], 10);
        const m2 = line.match(/@@\s*-\d+(?:,\d+)?\s+\+(\d+)/);
        if (m2) newLineNum = parseInt(m2[1], 10);
        nodes.push(
          <div key={i} className="pi-diff-line pi-diff-hunk">
            <span className="pi-diff-old-ln">...</span>
            <span className="pi-diff-new-ln">...</span>
            <span className="pi-diff-text">{line}</span>
          </div>
        );
      } else {
        let cls = "pi-diff-line";
        if (line.startsWith("---") || line.startsWith("+++")) {
          cls += " pi-diff-header";
        } else if (line.startsWith("+")) {
          cls += " pi-diff-add";
          newLineNum++;
        } else if (line.startsWith("-")) {
          cls += " pi-diff-del";
          oldLineNum++;
        } else if (line.startsWith("...")) {
          cls += " pi-diff-context";
          oldLineNum++;
          newLineNum++;
        }
        const marker = line.charAt(0);
        const text = line.substring(1);
        nodes.push(
          <div key={i} className={cls}>
            <span className="pi-diff-old-ln">{line.startsWith("+") ? "" : oldLineNum - (line.startsWith("-") ? 1 : 0)}</span>
            <span className="pi-diff-new-ln">{line.startsWith("-") ? "" : newLineNum - (line.startsWith("+") ? 1 : 0)}</span>
            <span className="pi-diff-marker">{marker === " " ? "" : marker}</span>
            <span className="pi-diff-text">{text}</span>
          </div>
        );
      }
    } else {
      if (contextStart < 0) contextStart = i;
    }
  }
  flushContext(lines.length);

  return <div className="pi-diff">{nodes}</div>;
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card pi-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="hero-title modal-title">Settings</div>
        <div className="pi-settings-list">
          {Object.entries(settings).map(([key, value]) => {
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
}

/**
 * Pi Harness Panel — displays live pi agent activity in a structured feed
 * with an input bar for sending messages to the pi session.
 *
 * Uses React.memo on individual entries so only the active streaming entry
 * re-renders on each delta — old entries are frozen.
 */
export function PiHarnessPanel({ sessionId }: PiHarnessPanelProps) {
  const dispatch = useAppDispatch();
  const [inputText, setInputText] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef<HTMLDivElement | null>(null);
  const unlistenersRef = useRef<UnlistenFn[]>([]);
  const scrollDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // State for native model/command pickers
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [showCommandsList, setShowCommandsList] = useState(false);
  const [commandsList, setCommandsList] = useState<string[]>([]);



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

  // Select this session's state from redux
  const sessionState = useAppSelector((s: RootState) =>
    sessionId ? s.piRpc.sessions[sessionId] : null,
  );

  const isRunning = sessionState?.isRunning ?? false;
  const isConnected = sessionState?.isConnected ?? false;
  const status = sessionState?.status ?? "disconnected";

  // Fetch current model on connect
  useEffect(() => {
    if (status === "connected") {
      void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_state" }));
    }
  }, [status, sessionId]);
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
            const { sessionId: eSid, id, name, input } = event.payload;
            if (eSid !== sid) return;
            dispatch(turnRunning(eSid));
            dispatch(toolUseStarted({ sessionId: eSid, id, name, input }));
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
        }),
      );

      listeners.push(
        await listen<PiRpcResponsePayload>("pi-rpc:response", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, command, data } = event.payload;
          if (eSid !== sid) return;
          if (command === "get_state") {
            // Extract current model from session state
            const stateData = data as { model?: { provider?: string; id?: string } | null };
            if (stateData?.model?.provider && stateData?.model?.id) {
              setCurrentModel(`${stateData.model.provider}/${stateData.model.id}`);
            }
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
              commands?: Array<{ name: string; description?: string }>;
            };
            if (cmdsData?.commands) {
              setCommandsList(
                cmdsData.commands.map(
                  (c) => `/${c.name}${c.description ? ` — ${c.description}` : ""}`,
                ),
              );
              setShowCommandsList(true);
            }
          } else if (command === "get_settings") {
            const sData = data as { settings?: Record<string, unknown> };
            if (sData?.settings) {
              setSettingsData(sData.settings);
              setShowSettings(true);
            }
          } else if (command === "get_session_tree") {
            const tData = data as { entries?: TreeEntry[] };
            if (tData?.entries && tData.entries.length > 0) {
              setTreeEntries(tData.entries);
              setShowTree(true);
            }
          }
        }),
      );

      listeners.push(
        await listen<PiRpcErrorPayload>("pi-rpc:error", (event) => {
          if (cancelled) return;
          const { sessionId: eSid, message } = event.payload;
          if (eSid !== sid) return;
          dispatch(sessionError({ sessionId: eSid, message }));
        }),
      );

      if (!cancelled) {
        unlistenersRef.current = listeners;
      }
    };

    void setupListeners();

    return () => {
      cancelled = true;
      listeners.forEach((u) => u());
    };
  }, [sessionId, dispatch]);

  // Use the last entry's content length as signal for auto-scroll (works for all types)
  const lastEntryLen = activityLog.length > 0
    ? (() => {
        const last = activityLog[activityLog.length - 1];
        if (last.type === "text" || last.type === "thinking") return last.delta.length;
        if (last.type === "tool-result") return last.content.length;
        if (last.type === "user-input") return last.text.length;
        return 0;
      })()
    : 0;
  useEffect(() => {
    if (!autoScroll || !activityFeedRef.current) return;
    if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    scrollDebounceRef.current = setTimeout(() => {
      if (activityFeedRef.current) {
        activityFeedRef.current.scrollTop = activityFeedRef.current.scrollHeight;
      }
    }, 50);
    return () => {
      if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    };
  }, [activityLog.length, lastEntryLen, autoScroll]);

  const handleScroll = useCallback(() => {
    const el = activityFeedRef.current;
    if (!el) return;
    const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
    setAutoScroll(isAtBottom);
  }, []);

  // Send a message — route /commands to native handlers or structured RPC
  const handleSend = useCallback(() => {
    if (!inputText.trim() || isRunning) return;

    const text = inputText.trim();
    setInputText("");

    // Intercept / commands for native handling
    if (text.startsWith("/")) {
      const parts = text.slice(1).split(/\s+/);
      const cmd = parts[0].toLowerCase();

      if (cmd === "model") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
        return;
      }
      if (cmd === "think" || cmd === "thinking") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "cycle_thinking_level" }));
        return;
      }
      if (cmd === "help") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_commands" }));
        return;
      }
      if (cmd === "compact") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "compact" }));
        return;
      }
      if (cmd === "new" || cmd === "new-session") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "new_session" }));
        return;
      }
      if (cmd === "settings") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
        return;
      }
      if (cmd === "tree") {
        void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_session_tree" }));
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
    [handleSend, isRunning, sessionId],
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
      {/* Toolbar */}
      <div className="pi-toolbar">
        <span className="pi-toolbar-title">
          🤖 Pi Harness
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
          <span className={`pi-status-dot ${status}`} />
          {status}
        </span>
      </div>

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
          // Find tool-use + tool-result pairs
          for (let i = 0; i < activityLog.length; i++) {
            if (skip.has(i)) continue;
            const entry = activityLog[i];
            if (entry.type === "tool-use" && "id" in entry) {
              const tu = entry as PiRpcActivityEntry & { id: string; name: string; input: unknown };
              // Look ahead for matching tool-result
              const resultIdx = activityLog.findIndex(
                (e, j) => j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
              );
              if (resultIdx !== -1) {
                skip.add(resultIdx);
                const tr = activityLog[resultIdx] as PiRpcActivityEntry & { content: string; isError: boolean };
                const isDiff = isDiffContent(tr.content);
                const isEditTool = tu.name === "edit" || tu.name === "write" || tu.name === "replace";
                rendered.push(
                  <details key={i} className="pi-entry-collapsible" open={isEditTool}>
                    <summary className="pi-entry-summary">
                      <span>🔧</span> <strong>{tu.name}</strong>{" "}
                      <span className="dimmed">{truncateJson(tu.input, 100)}</span>
                    </summary>
                    <div className="pi-entry-body">
                      {isDiff ? <DiffRenderer content={tr.content} /> : <pre className="pi-entry-pre">{tr.content}</pre>}
                    </div>
                  </details>
                );
                continue;
              }
            }
            // Fall through: render unpaired entries normally
            const isStreaming = isRunning && (
              (entry.type === "text" && i === lastTextIdx) ||
              (entry.type === "thinking" && i === lastThinkingIdx)
            );
            rendered.push(
              <ActivityEntry key={i} entry={entry} isStreaming={isStreaming} />
            );
          }
          return rendered;
        })()}
      </div>

      {/* Input bar */}
      <div className="pi-input-bar">
        <textarea
          ref={inputRef}
          className="pi-input-textarea"
          placeholder={
            isRunning
              ? "Pi is running — wait for idle..."
              : !isConnected
                ? "Connecting..."
                : "Type a message for pi..."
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
          onClick={handleSend}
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

