import { useMemo, useCallback } from "react";
import type { MarkdownMode, OpenTab } from "../types";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { tabMarkdownModeChanged } from "../store/slices/tabsSlice";
import type { RootState } from "../store/store";

export function useMarkdownModes({
  activeTabId,
  activeTab,
}: {
  activeTabId: string | null;
  activeTab: OpenTab | null;
}) {
  const dispatch = useAppDispatch();
  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);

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
      const previous = markdownModes[activeTabId] ?? "preview";
      const resolved = typeof next === "function" ? next(previous) : next;
      if (resolved === previous) return;
      dispatch(tabMarkdownModeChanged({ tabId: activeTabId, mode: resolved }));
    },
    [activeTabId, activeTab, markdownModes, dispatch],
  );

  return { markdownMode, markdownModes, setMarkdownMode };
}
