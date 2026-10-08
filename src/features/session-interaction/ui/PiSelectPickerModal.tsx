import React, { useEffect, useId, useRef, useState } from "react";

/**
 * Generic filterable picker modal.
 * Used for model selection, session resuming, extension commands, and question-select dialogs.
 */
export function SelectPickerModal({
  title,
  items,
  filterPlaceholder,
  renderItem,
  filterMatch,
  onSelect,
  onClose,
  emptyMessage,
}: {
  title: string;
  items: unknown[];
  filterPlaceholder: string;
  renderItem: (item: unknown, index: number) => React.ReactNode;
  filterMatch: (item: unknown, query: string) => boolean;
  onSelect: (item: unknown) => void;
  onClose: () => void;
  emptyMessage?: string;
}) {
  const [filter, setFilter] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const titleId = useId();
  const descriptionId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  // Reset selected index when filter changes — intentional effect, not derived state
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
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
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card pi-select-picker"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="pi-select-header">
          <span className="dialog-eyebrow">Pi picker</span>
          <h2 id={titleId} className="hero-title modal-title">
            {title}
          </h2>
          <p id={descriptionId} className="pi-select-description">
            Type to filter, then use arrow keys or click a row to choose.
          </p>
        </div>
        <input
          ref={inputRef}
          className="modal-input pi-select-filter"
          type="text"
          aria-label={`Filter ${title}`}
          placeholder={filterPlaceholder}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={handleInputKeyDown}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        <div
          className="pi-select-list"
          ref={listRef}
          onKeyDown={handleListKeyDown}
          role="listbox"
          aria-label={`${title} options`}
        >
          {filtered.length === 0 && (
            <div className="pi-placeholder-text pi-select-empty" role="status">
              {items.length === 0 && emptyMessage ? emptyMessage : `No matches for "${filter}"`}
            </div>
          )}
          {filtered.map((item, i) => (
            <button
              key={i}
              type="button"
              className={`pi-select-option${i === selectedIndex ? " pi-select-selected" : ""}`}
              tabIndex={i === selectedIndex ? 0 : -1}
              role="option"
              aria-selected={i === selectedIndex}
              onClick={() => handleSelect(item)}
              onMouseEnter={() => setSelectedIndex(i)}
            >
              {renderItem(item, i)}
            </button>
          ))}
        </div>
        <div className="artifact-actions modal-actions">
          <span className="pi-filter-count modal-actions-meta">
            {filtered.length} of {items.length}
          </span>
          <button type="button" className="secondary-button compact-button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
