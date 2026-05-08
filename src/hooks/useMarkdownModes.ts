import { useState, useMemo, useCallback } from "react";
import type { MarkdownMode, OpenTab } from "../types";

export function useMarkdownModes({
  activeTabId,
  activeTab,
}: {
  activeTabId: string | null;
  activeTab: OpenTab | null;
}) {
  const [markdownModes, setMarkdownModes] = useState<Record<string, MarkdownMode>>({});

  const markdownMode: MarkdownMode = useMemo(() => {
    if (!activeTab) return "split";
    if (
      activeTab.isReadOnly ||
      activeTab.kind === "live-cockpit" ||
      activeTab.kind === "agent-diff"
    )
      return "preview";
    return markdownModes[activeTab.id] ?? "preview";
  }, [activeTab, markdownModes]);

  const setMarkdownMode: React.Dispatch<React.SetStateAction<MarkdownMode>> = useCallback(
    (next) => {
      if (
        !activeTabId ||
        !activeTab ||
        activeTab.isReadOnly ||
        activeTab.kind === "live-cockpit" ||
        activeTab.kind === "agent-diff"
      ) {
        return;
      }
      setMarkdownModes((current) => {
        const previous = current[activeTabId] ?? "preview";
        const resolved = typeof next === "function" ? next(previous) : next;
        if (resolved === previous) return current;
        return { ...current, [activeTabId]: resolved };
      });
    },
    [activeTabId, activeTab],
  );

  return { markdownMode, markdownModes, setMarkdownMode };
}
