import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

type FilterableSingleSelectFieldProps<T> = {
  label: string;
  items: readonly T[];
  selectedKey: string;
  missingSelectionLabel?: string;
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  getFilterText: (item: T) => string;
  getOptionClassName?: (item: T) => string | undefined;
  onChange: (item: T) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyText?: string;
  noMatchesText?: string;
  className?: string;
  onOpenChange?: (open: boolean) => void;
};

type ListPosition = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

const PICKER_OPEN_EVENT = "pivan-filterable-single-select-open";

function isPrintableKey(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey;
}

export function FilterableSingleSelectField<T>({
  label,
  items,
  selectedKey,
  missingSelectionLabel = "None",
  getKey,
  getLabel,
  getFilterText,
  getOptionClassName,
  onChange,
  disabled = false,
  placeholder = "Filter options…",
  emptyText = "No options are available.",
  noMatchesText = "No options match the current filter.",
  className,
  onOpenChange,
}: FilterableSingleSelectFieldProps<T>) {
  const instanceId = useId();
  const inputId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listPosition, setListPosition] = useState<ListPosition | null>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return items;
    return items.filter((item) => getFilterText(item).toLowerCase().includes(normalizedQuery));
  }, [getFilterText, items, normalizedQuery]);
  const selectedItem = items.find((item) => getKey(item) === selectedKey) ?? null;
  const selectedLabel = selectedItem ? getLabel(selectedItem) : missingSelectionLabel;
  const activeOptionId = open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined;

  const updateListPosition = useCallback(() => {
    const inputElement = inputRef.current;
    if (!inputElement) return;
    const rect = inputElement.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const margin = 8;
    const gap = 4;
    const preferredMaxHeight = 220;
    const minimumHeight = 96;
    const availableBelow = viewportHeight - rect.bottom - margin - gap;
    const availableAbove = rect.top - margin - gap;
    const placeAbove = availableBelow < minimumHeight && availableAbove > availableBelow;
    const availableHeight = Math.max(minimumHeight, placeAbove ? availableAbove : availableBelow);
    const maxHeight = Math.min(preferredMaxHeight, availableHeight);
    const unclampedLeft = rect.left;
    const width = Math.max(160, Math.min(rect.width, viewportWidth - margin * 2));
    const left = Math.min(Math.max(margin, unclampedLeft), viewportWidth - width - margin);
    const top = placeAbove
      ? Math.max(margin, rect.top - maxHeight - gap)
      : Math.min(rect.bottom + gap, viewportHeight - margin - maxHeight);

    setListPosition({ top, left, width, maxHeight });
  }, []);

  function openPicker(initialQuery = "") {
    if (disabled || items.length === 0) return;
    window.dispatchEvent(new CustomEvent(PICKER_OPEN_EVENT, { detail: instanceId }));
    setQuery(initialQuery);
    setOpen(true);
    const selectedIndex = items.findIndex((item) => getKey(item) === selectedKey);
    setActiveIndex(selectedIndex >= 0 && initialQuery === "" ? selectedIndex : 0);
  }

  const closePicker = useCallback(({ restoreFocus = false }: { restoreFocus?: boolean } = {}) => {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    setListPosition(null);
    if (restoreFocus) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, []);

  function chooseItem(item: T) {
    onChange(item);
    closePicker({ restoreFocus: true });
  }

  function moveActive(delta: number) {
    if (filteredItems.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((current) => {
      if (current < 0) return delta > 0 ? 0 : filteredItems.length - 1;
      return Math.min(Math.max(current + delta, 0), filteredItems.length - 1);
    });
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (disabled) return;
    const nextQuery = event.target.value;
    if (!open) openPicker(nextQuery);
    setQuery(nextQuery);
    setActiveIndex(0);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;

    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      closePicker({ restoreFocus: true });
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) openPicker();
      else moveActive(1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openPicker();
      else moveActive(-1);
      return;
    }

    if (event.key === "Enter" && open) {
      event.preventDefault();
      const item = filteredItems[activeIndex];
      if (item) chooseItem(item);
      return;
    }

    if (event.key === "Tab" && open) {
      closePicker();
      return;
    }

    if ((event.key === "Backspace" || event.key === "Delete") && !open) {
      event.preventDefault();
      openPicker("");
      return;
    }

    if (isPrintableKey(event) && !open) {
      event.preventDefault();
      openPicker(event.key);
    }
  }

  useEffect(() => {
    onOpenChange?.(open);
    return () => {
      if (open) onOpenChange?.(false);
    };
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) return;

    const handleOtherPickerOpen = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail === instanceId) return;
      closePicker();
    };

    const handleOutsideInteraction = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (inputRef.current?.contains(target) || listRef.current?.contains(target)) return;
      closePicker();
    };

    window.addEventListener(PICKER_OPEN_EVENT, handleOtherPickerOpen);
    document.addEventListener("pointerdown", handleOutsideInteraction, true);
    document.addEventListener("click", handleOutsideInteraction, true);
    return () => {
      window.removeEventListener(PICKER_OPEN_EVENT, handleOtherPickerOpen);
      document.removeEventListener("pointerdown", handleOutsideInteraction, true);
      document.removeEventListener("click", handleOutsideInteraction, true);
    };
  }, [closePicker, instanceId, open]);

  useLayoutEffect(() => {
    if (!open) return;

    updateListPosition();
    window.addEventListener("resize", updateListPosition);
    window.addEventListener("scroll", updateListPosition, true);
    return () => {
      window.removeEventListener("resize", updateListPosition);
      window.removeEventListener("scroll", updateListPosition, true);
    };
  }, [filteredItems.length, open, updateListPosition]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, open]);

  const rootClassName = ["filterable-single-select-field", className].filter(Boolean).join(" ");
  const listStyle: CSSProperties | undefined = listPosition
    ? {
        top: listPosition.top,
        left: listPosition.left,
        width: listPosition.width,
        maxHeight: listPosition.maxHeight,
      }
    : undefined;

  return (
    <div className={rootClassName}>
      <label className="modal-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="filterable-single-select-control">
        <input
          ref={inputRef}
          id={inputId}
          className="modal-input filterable-single-select-input"
          value={open ? query : selectedLabel}
          onClick={() => openPicker()}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
          placeholder={open ? placeholder : undefined}
          disabled={disabled}
          readOnly={!open}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        <span className="filterable-single-select-caret" aria-hidden="true">
          ▾
        </span>
      </div>
      {open
        ? createPortal(
            <div
              ref={listRef}
              id={listId}
              className="filterable-single-select-list"
              role="listbox"
              aria-label={`${label} options`}
              style={listStyle}
            >
              {items.length === 0 ? <p className="modal-help-text">{emptyText}</p> : null}
              {items.length > 0 && filteredItems.length === 0 ? (
                <p className="modal-help-text">{noMatchesText}</p>
              ) : null}
              {filteredItems.map((item, index) => {
                const key = getKey(item);
                const selected = key === selectedKey;
                const active = index === activeIndex;
                return (
                  <button
                    id={`${listId}-option-${index}`}
                    key={key}
                    ref={(element) => {
                      optionRefs.current[index] = element;
                    }}
                    type="button"
                    className={[
                      "filterable-single-select-option",
                      selected ? "selected" : "",
                      active ? "active" : "",
                      getOptionClassName?.(item),
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    role="option"
                    aria-selected={selected}
                    tabIndex={-1}
                    onClick={() => chooseItem(item)}
                    onMouseEnter={() => setActiveIndex(index)}
                    disabled={disabled}
                  >
                    {getLabel(item)}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
