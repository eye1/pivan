import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectRecentsEntries, selectRecentsPickerVisible } from "../state/recentsSelectors";
import { userRecentsPickerHidden } from "../../../store/slices/uiPrefsSlice";
import { openFile } from "../state/tabsThunks";
import type { RecentsEntry } from "../state/recentsSlice";

export function RecentsPickerModal() {
  const dispatch = useAppDispatch();
  const visible = useAppSelector(selectRecentsPickerVisible);
  const allEntries = useAppSelector(selectRecentsEntries);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterText, setFilterText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo(() => {
    if (!filterText.trim()) return allEntries;
    const q = filterText.toLowerCase();
    return allEntries.filter((e) => {
      const parts = e.path.split("/");
      const filename = (parts[parts.length - 1] ?? "").toLowerCase();
      return filename.includes(q);
    });
  }, [allEntries, filterText]);

  useEffect(() => {
    if (visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Each open starts a fresh filter/selection before focusing the input; this is modal-lifetime state, not a hidden projection.
      setSelectedIndex(0);
      setFilterText("");
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [visible]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A changed filter must reset keyboard selection rather than reuse an index from different results.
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

    const handleKeyDown = (e: KeyboardEvent) => {
      const isInputFocused = document.activeElement === inputRef.current;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dispatch(userRecentsPickerHidden());
        return;
      }

      if (isInputFocused) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          listRef.current?.focus();
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => Math.min(i + 1, entries.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const entry = entries[selectedIndex];
        if (entry) {
          void dispatch(openFile({ path: entry.path, source: entry.source }));
          dispatch(userRecentsPickerHidden());
        }
        return;
      }
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
        inputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [visible, dispatch, entries, selectedIndex]);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        dispatch(userRecentsPickerHidden());
      }
    },
    [dispatch],
  );

  if (!visible) return null;

  const formatEntry = (entry: RecentsEntry) => {
    const parts = entry.path.split("/");
    const filename = parts[parts.length - 1] ?? entry.path;
    const start = Math.max(0, parts.length - 4);
    const trail = parts.slice(start, parts.length - 1).join("/");
    return { filename, parent: trail };
  };

  return (
    <div className="recents-picker-backdrop" onClick={handleBackdropClick}>
      <div className="recents-picker-card">
        <div className="recents-picker-header">
          <span className="recents-picker-title">Recent files</span>
          <span className="recents-picker-cmd">⌘E</span>
        </div>
        <input
          ref={inputRef}
          className="recents-picker-filter"
          type="text"
          placeholder="Type to filter…"
          value={filterText}
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setFilterText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") dispatch(userRecentsPickerHidden());
              if (e.key === "ArrowUp") listRef.current?.focus();
              if (e.key === "Enter") {
                const entry = entries[selectedIndex];
                if (entry) {
                  void dispatch(openFile({ path: entry.path, source: entry.source }));
                  dispatch(userRecentsPickerHidden());
                }
              }
            }
          }}
        />
        <div className="recents-picker-list" ref={listRef} tabIndex={-1}>
          {entries.length === 0 ? (
            <div className="recents-picker-empty">
              {filterText ? "No matching files" : "No recent files yet"}
            </div>
          ) : (
            entries.map((entry, idx) => {
              const { filename, parent } = formatEntry(entry);
              return (
                <button
                  key={entry.path}
                  className={`recents-picker-item${idx === selectedIndex ? " selected" : ""}`}
                  onClick={() => {
                    void dispatch(openFile({ path: entry.path, source: entry.source }));
                    dispatch(userRecentsPickerHidden());
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <span className="recents-picker-filename">{filename}</span>
                  {parent ? <span className="recents-picker-parent">{parent}</span> : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
