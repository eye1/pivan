import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectLivePiRpcSessionId } from "../store/selectors/harnessSelectors";
import { selectPiRpcActivityLogForSession } from "../store/selectors/piRpcSelectors";
import {
  selectAiMessagesPickerIncludeThinking,
  selectAiMessagesPickerVisible,
} from "../store/selectors/uiPrefsSelectors";
import { userAiMessagesPickerHidden } from "../store/slices/uiPrefsSlice";
import { aiMessageTabOpened } from "../store/slices/tabsSlice";
import { deriveAiSessionContext, type AiSessionMessage } from "../lib/aiSessionContext";
import type { RootState } from "../store/store";
import { relativeTime } from "../utils";

function messageIcon(kind: AiSessionMessage["kind"]): string {
  return kind === "assistant" ? "💬" : "💭";
}

function openMessage(dispatch: ReturnType<typeof useAppDispatch>, message: AiSessionMessage): void {
  dispatch(
    aiMessageTabOpened({
      id: message.id,
      kind: message.kind,
      label: message.label,
      body: message.body,
      ts: message.ts,
    }),
  );
  dispatch(userAiMessagesPickerHidden());
}

export function AiMessagesPickerModal() {
  const dispatch = useAppDispatch();
  const visible = useAppSelector(selectAiMessagesPickerVisible);
  const includeThinking = useAppSelector(selectAiMessagesPickerIncludeThinking);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const activityLog = useAppSelector((state: RootState) =>
    selectPiRpcActivityLogForSession(state, livePiRpcSessionId),
  );
  const allMessages = useMemo(() => deriveAiSessionContext(activityLog).messages, [activityLog]);
  const hasThinkingMessages = useMemo(
    () => allMessages.some((message) => message.kind === "thinking"),
    [allMessages],
  );
  const messages = useMemo(() => {
    if (includeThinking) return allMessages;
    return allMessages.filter((message) => message.kind === "assistant");
  }, [allMessages, includeThinking]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterText, setFilterText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo(() => {
    if (!filterText.trim()) return messages;
    const q = filterText.toLowerCase();
    return messages.filter(
      (message) =>
        message.label.toLowerCase().includes(q) ||
        message.preview.toLowerCase().includes(q) ||
        message.kind.includes(q),
    );
  }, [messages, filterText]);

  useEffect(() => {
    if (visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedIndex(0);
      setFilterText("");
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [visible]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedIndex(0);
  }, [filterText]);

  useEffect(() => {
    if (!visible) return;
    const list = listRef.current;
    if (!list) return;
    const selected = list.children[selectedIndex] as HTMLElement | undefined;
    selected?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, visible]);

  useEffect(() => {
    if (!visible) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const isInputFocused = document.activeElement === inputRef.current;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dispatch(userAiMessagesPickerHidden());
        return;
      }

      if (isInputFocused) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          listRef.current?.focus();
        }
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setSelectedIndex((index) => Math.min(index + 1, entries.length - 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setSelectedIndex((index) => Math.max(index - 1, 0));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const entry = entries[selectedIndex];
        if (entry) openMessage(dispatch, entry);
        return;
      }
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
        inputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [visible, dispatch, entries, selectedIndex]);

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent) => {
      if (event.target === event.currentTarget) dispatch(userAiMessagesPickerHidden());
    },
    [dispatch],
  );

  if (!visible) return null;

  return (
    <div
      className="recents-picker-backdrop ai-messages-picker-backdrop"
      onClick={handleBackdropClick}
    >
      <div className="recents-picker-card ai-messages-picker-card">
        <div className="recents-picker-header">
          <span className="recents-picker-title">
            Recent AI messages{includeThinking ? " + thinking" : ""}
          </span>
          <span className="recents-picker-cmd">⌘⇧E toggles thinking</span>
        </div>
        <input
          ref={inputRef}
          className="recents-picker-filter"
          type="text"
          placeholder="Type to filter messages…"
          value={filterText}
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setFilterText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" || event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Escape") dispatch(userAiMessagesPickerHidden());
              if (event.key === "ArrowUp") listRef.current?.focus();
              if (event.key === "Enter") {
                const entry = entries[selectedIndex];
                if (entry) openMessage(dispatch, entry);
              }
            }
          }}
        />
        <div className="recents-picker-list ai-messages-picker-list" ref={listRef} tabIndex={-1}>
          {entries.length === 0 ? (
            <div className="recents-picker-empty">
              {filterText
                ? "No matching AI messages"
                : includeThinking
                  ? "No assistant or thinking messages yet"
                  : hasThinkingMessages
                    ? "No assistant messages yet — press ⌘⇧E again to include thinking"
                    : "No assistant messages yet"}
            </div>
          ) : (
            entries.map((entry, index) => (
              <button
                key={entry.id}
                className={`recents-picker-item ai-messages-picker-item${index === selectedIndex ? " selected" : ""}`}
                onClick={() => openMessage(dispatch, entry)}
                onMouseEnter={() => setSelectedIndex(index)}
              >
                <span className="ai-messages-picker-title-line">
                  <span>{messageIcon(entry.kind)}</span>
                  <span className="recents-picker-filename">{entry.label}</span>
                  <span className="recents-picker-parent">{relativeTime(entry.ts)}</span>
                </span>
                <span className="ai-messages-picker-preview">{entry.preview}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
