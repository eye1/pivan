import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

type FilterableSingleSelectFieldProps<T> = {
  label: string;
  items: readonly T[];
  selectedKey: string;
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  getFilterText: (item: T) => string;
  onChange: (item: T) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyText?: string;
  noMatchesText?: string;
  className?: string;
};

export function FilterableSingleSelectField<T>({
  label,
  items,
  selectedKey,
  getKey,
  getLabel,
  getFilterText,
  onChange,
  disabled = false,
  placeholder = "Filter options…",
  emptyText = "No options are available.",
  noMatchesText = "No options match the current filter.",
  className,
}: FilterableSingleSelectFieldProps<T>) {
  const inputId = useId();
  const listId = useId();
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return items;
    return items.filter((item) => getFilterText(item).toLowerCase().includes(normalizedQuery));
  }, [getFilterText, items, normalizedQuery]);
  const selectedItem = items.find((item) => getKey(item) === selectedKey) ?? null;

  function chooseItem(item: T) {
    onChange(item);
    setQuery("");
    setActiveIndex(-1);
  }

  function focusOption(index: number) {
    setActiveIndex(index);
    optionRefs.current[index]?.focus();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && filteredItems.length > 0) {
      event.preventDefault();
      focusOption(0);
    }
  }

  function handleOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(Math.min(index + 1, filteredItems.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index <= 0) {
        setActiveIndex(-1);
        document.getElementById(inputId)?.focus();
      } else {
        focusOption(index - 1);
      }
    }
  }

  const rootClassName = ["filterable-single-select-field", className].filter(Boolean).join(" ");

  return (
    <div className={rootClassName}>
      <label className="modal-label" htmlFor={inputId}>
        {label}
        <span className="filterable-single-select-current">
          Selected: {selectedItem ? getLabel(selectedItem) : "None"}
        </span>
        <input
          id={inputId}
          className="modal-input filterable-single-select-input"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          role="combobox"
          aria-label={label}
          aria-expanded={!disabled}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </label>
      <div
        id={listId}
        className="filterable-single-select-list"
        role="listbox"
        aria-label={`${label} options`}
      >
        {items.length === 0 ? <p className="modal-help-text">{emptyText}</p> : null}
        {items.length > 0 && filteredItems.length === 0 ? (
          <p className="modal-help-text">{noMatchesText}</p>
        ) : null}
        {filteredItems.map((item, index) => {
          const key = getKey(item);
          const selected = key === selectedKey;
          return (
            <button
              key={key}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              className={
                selected
                  ? "filterable-single-select-option selected"
                  : "filterable-single-select-option"
              }
              role="option"
              aria-selected={selected}
              tabIndex={index === activeIndex ? 0 : -1}
              onClick={() => chooseItem(item)}
              onKeyDown={(event) => handleOptionKeyDown(event, index)}
              disabled={disabled}
            >
              {getLabel(item)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
