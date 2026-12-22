import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

export function SelectPickerModal({
  title,
  items,
  filterPlaceholder,
  renderItem,
  filterMatch,
  onSelect,
  onClose,
  emptyMessage,
  getItemKey,
  getGroup,
  status,
  controls,
}: {
  title: string;
  items: unknown[];
  filterPlaceholder: string;
  renderItem: (item: unknown, index: number) => React.ReactNode;
  filterMatch: (item: unknown, query: string) => boolean;
  onSelect: (item: unknown) => void;
  onClose: () => void;
  emptyMessage?: string;
  getItemKey?: (item: unknown) => string;
  getGroup?: (item: unknown) => string;
  status?: React.ReactNode;
  controls?: React.ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusedOption = useRef<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!inputRef.current?.closest('[role="dialog"]')?.contains(document.activeElement))
        inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, []);

  const matching = filter.trim()
    ? items.filter((item) => filterMatch(item, filter.toLowerCase()))
    : items;
  const groups = new Map<string, unknown[]>();
  for (const item of matching) {
    const group = getGroup?.(item) ?? "";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(item);
  }
  const filtered = [...groups.values()].flat();

  const keyOf = (item: unknown) => getItemKey?.(item) ?? String(items.indexOf(item));
  const selectedIndex = filtered.findIndex((item) => keyOf(item) === selectedKey);
  const options = () => listRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
  const focusOption = (index: number) => {
    if (!filtered[index]) return;
    setSelectedKey(keyOf(filtered[index]));
    const option = options()?.[index];
    option?.focus();
    option?.scrollIntoView({ block: "nearest" });
  };
  useLayoutEffect(() => {
    if (focusedOption.current === null || document.activeElement !== document.body) return;
    if (selectedIndex >= 0) options()?.[selectedIndex]?.focus();
    else {
      focusedOption.current = null;
      inputRef.current?.focus();
    }
  });

  const handleSelect = (item: unknown) => {
    onSelect(item);
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" && filtered.length > 0) {
      e.preventDefault();
      focusOption(0);
    }
  };

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    const idx = selectedIndex;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(idx + 1, filtered.length - 1);
      focusOption(next);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (idx <= 0) {
        setSelectedKey(null);
        inputRef.current?.focus();
      } else {
        const prev = idx - 1;
        focusOption(prev);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (idx >= 0 && idx < filtered.length) {
        handleSelect(filtered[idx]);
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card pi-select-picker"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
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
          onChange={(e) => {
            setFilter(e.target.value);
            setSelectedKey(null);
          }}
          onKeyDown={handleInputKeyDown}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        {controls ? (
          <div className="pi-select-controls">
            {controls}
            {status ? (
              <div role="status" className="pi-select-description">
                {status}
              </div>
            ) : null}
          </div>
        ) : status ? (
          <div role="status" className="pi-select-description">
            {status}
          </div>
        ) : null}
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
          {[...groups].map(([group, groupItems]) => (
            <div
              key={group}
              role={group ? "group" : "presentation"}
              aria-label={group || undefined}
            >
              {group ? (
                <div className="pi-select-group-title" role="presentation">
                  {group}
                </div>
              ) : null}
              {groupItems.map((item) => {
                const key = keyOf(item);
                const selected = key === selectedKey;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`pi-select-option${selected ? " pi-select-selected" : ""}`}
                    tabIndex={selected ? 0 : -1}
                    role="option"
                    aria-selected={selected}
                    onClick={() => handleSelect(item)}
                    onFocus={() => {
                      focusedOption.current = key;
                      setSelectedKey(key);
                    }}
                    onBlur={(event) => {
                      if (
                        event.relatedTarget &&
                        !listRef.current?.contains(event.relatedTarget as Node)
                      )
                        focusedOption.current = null;
                    }}
                    onMouseEnter={() => setSelectedKey(key)}
                  >
                    {renderItem(item, filtered.indexOf(item))}
                  </button>
                );
              })}
            </div>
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
