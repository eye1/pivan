import { useState, useRef, useEffect, useCallback } from "react";
import Mark from "mark.js";

interface MarkdownSearchBarProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export function MarkdownSearchBar({ containerRef }: MarkdownSearchBarProps) {
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [totalMatches, setTotalMatches] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const markInstanceRef = useRef<Mark | null>(null);
  const markElementsRef = useRef<NodeListOf<HTMLElement> | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  // Initialize mark instance when container becomes available
  useEffect(() => {
    if (containerRef.current) {
      markInstanceRef.current = new Mark(containerRef.current);
    }
  }, [containerRef]);

  // ---- callbacks (must be defined before effects that reference them) ----

  const clearMarks = useCallback(() => {
    markInstanceRef.current?.unmark();
    markElementsRef.current = null;
    setTotalMatches(0);
    setActiveIndex(-1);
  }, []);

  const dismiss = useCallback(() => {
    clearMarks();
    setVisible(false);
    setQuery("");
  }, [clearMarks]);

  const open = useCallback(() => {
    setVisible(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  // ---- effects ----

  // Keyboard shortcut: Cmd+F / Ctrl+F to toggle
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        open();
      }
      if (e.key === "Escape" && visible) {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [visible, open, dismiss]);

  // Listen for external open-from-button event
  useEffect(() => {
    const handler = () => open();
    window.addEventListener("md-preview-search-open", handler);
    return () => window.removeEventListener("md-preview-search-open", handler);
  }, [open]);

  const runSearch = useCallback(
    (q: string) => {
      if (!markInstanceRef.current) return;

      markInstanceRef.current.unmark();

      if (!q.trim()) {
        markElementsRef.current = null;
        setTotalMatches(0);
        setActiveIndex(-1);
        return;
      }

      markInstanceRef.current.mark(q, {
        separateWordSearch: false,
        done: (count) => {
          setTotalMatches(count);
          if (count > 0) {
            const marks = containerRef.current?.querySelectorAll<HTMLElement>("mark");
            markElementsRef.current = marks ?? null;
            setActiveIndex(0);
            if (marks && marks.length > 0) {
              marks[0].classList.add("search-active");
              marks[0].scrollIntoView({ block: "center", behavior: "smooth" });
            }
          } else {
            markElementsRef.current = null;
            setActiveIndex(-1);
          }
        },
      });
    },
    [containerRef],
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setQuery(value);

      if (debounceTimerRef.current !== null) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = window.setTimeout(() => runSearch(value), 250);
    },
    [runSearch],
  );

  const navigate = useCallback(
    (delta: 1 | -1) => {
      const marks = markElementsRef.current;
      if (!marks || marks.length === 0) return;

      if (activeIndex >= 0 && activeIndex < marks.length) {
        marks[activeIndex].classList.remove("search-active");
      }

      const nextIndex = (((activeIndex + delta) % marks.length) + marks.length) % marks.length;
      setActiveIndex(nextIndex);

      const el = marks[nextIndex];
      el.classList.add("search-active");
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    [activeIndex],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        navigate(e.shiftKey ? -1 : 1);
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss();
      }
    },
    [navigate, dismiss],
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearMarks();
      if (debounceTimerRef.current !== null) clearTimeout(debounceTimerRef.current);
    };
  }, [clearMarks]);

  if (!visible) return null;

  return (
    <div className="md-search-bar">
      <input
        ref={inputRef}
        type="text"
        className="md-search-input"
        placeholder="Search in preview…"
        value={query}
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      <span className="md-search-counter" title="Match counter">
        {totalMatches > 0 ? `${activeIndex + 1} of ${totalMatches}` : query ? "0 of 0" : ""}
      </span>
      <button
        type="button"
        className="md-search-nav-btn"
        onClick={() => navigate(-1)}
        disabled={totalMatches === 0}
        title="Previous match (Shift+Enter)"
      >
        ▲
      </button>
      <button
        type="button"
        className="md-search-nav-btn"
        onClick={() => navigate(1)}
        disabled={totalMatches === 0}
        title="Next match (Enter)"
      >
        ▼
      </button>
      <button
        type="button"
        className="md-search-close-btn"
        onClick={dismiss}
        title="Close search (Escape)"
      >
        ✕
      </button>
    </div>
  );
}
