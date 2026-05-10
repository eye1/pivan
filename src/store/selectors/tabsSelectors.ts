import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { OpenTab } from "../../types";

export const selectTabsById = (s: RootState) => s.tabs.byId;
export const selectTabsOrder = (s: RootState) => s.tabs.order;
export const selectActiveTabId = (s: RootState) => s.tabs.activeTabId;

export const selectOpenTabs = createSelector(
  [selectTabsById, selectTabsOrder],
  (byId, order) => order.map((id) => byId[id]).filter(Boolean) as OpenTab[],
);

export const selectActiveTab = createSelector(
  [selectTabsById, selectActiveTabId],
  (byId, activeId) => (activeId && byId[activeId]) ? byId[activeId] : null,
);

export const selectIsLiveCockpitOpen = createSelector(
  [selectTabsById],
  (byId) => Object.values(byId).some((t) => t.kind === "live-cockpit"),
);

export const selectMarkdownModeForTab = (tabId: string | null) =>
  (s: RootState): string => {
    if (!tabId) return s.tabs.globalMarkdownMode;
    return s.tabs.markdownModeByTabId[tabId] ?? s.tabs.globalMarkdownMode;
  };
