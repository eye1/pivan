import { useEffect, useRef, useState } from "react";

export interface AutocompleteState {
  showAutocomplete: boolean;
  autocompleteItems: Array<{ name: string; description: string; source: string }>;
  autocompleteIdx: number;
  acRef: React.RefObject<HTMLDivElement | null>;
  handleAutocompleteKeyDown: (
    e: React.KeyboardEvent,
    onSelect: (text: string) => void,
    setInputText: (text: string) => void,
  ) => boolean;
}

/**
 * Manages slash-command autocomplete state and keyboard navigation.
 * Filters allCommands against the current /prefix in inputText.
 * Respects the enableSkillCommands setting.
 */
export function usePiAutocomplete(
  inputText: string,
  allCommands: Array<{ name: string; description: string; source: string }>,
  enableSkillCommands: boolean | undefined,
): AutocompleteState {
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteItems, setAutocompleteItems] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const [autocompleteIdx, setAutocompleteIdx] = useState(-1);
  const acRef = useRef<HTMLDivElement>(null);

  // Scroll selection into view
  useEffect(() => {
    if (autocompleteIdx < 0 || !acRef.current) return;
    const el = acRef.current.children[autocompleteIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [autocompleteIdx]);

  // Filter commands based on input prefix
  useEffect(() => {
    if (inputText.startsWith("/") && !inputText.includes(" ")) {
      const q = inputText.slice(1).toLowerCase();
      let matches = allCommands.filter((c) => c.name.toLowerCase().startsWith(q));
      if (enableSkillCommands === false) {
        matches = matches.filter((c) => c.source !== "skill");
      }
      if (matches.length > 0) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Command/prefix/skill-setting changes reset the navigable matches and selection; gesture dismissal remains local state.
        setAutocompleteItems(matches);
        setAutocompleteIdx(-1);
        setShowAutocomplete(true);
      } else {
        setShowAutocomplete(false);
      }
    } else {
      setShowAutocomplete(false);
    }
  }, [inputText, allCommands, enableSkillCommands]);

  /**
   * Handle keyboard events for autocomplete navigation.
   * Returns true if the event was consumed (caller should stop propagation).
   */
  const handleAutocompleteKeyDown = (
    e: React.KeyboardEvent,
    onSelect: (text: string) => void,
    setInputText: (text: string) => void,
  ): boolean => {
    if (!showAutocomplete || autocompleteItems.length === 0) return false;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAutocompleteIdx((prev) => Math.min(prev + 1, autocompleteItems.length - 1));
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setAutocompleteIdx((prev) => (prev <= 0 ? -1 : prev - 1));
      return true;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const sel =
        autocompleteIdx >= 0 ? autocompleteItems[autocompleteIdx].name : autocompleteItems[0].name;
      setShowAutocomplete(false);
      onSelect(`/${sel} `);
      return true;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const sel =
        autocompleteIdx >= 0 ? autocompleteItems[autocompleteIdx].name : autocompleteItems[0].name;
      setInputText(`/${sel} `);
      setShowAutocomplete(false);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setShowAutocomplete(false);
      return true;
    }
    return false;
  };

  return {
    showAutocomplete,
    autocompleteItems,
    autocompleteIdx,
    acRef,
    handleAutocompleteKeyDown,
  };
}
