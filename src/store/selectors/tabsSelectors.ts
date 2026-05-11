import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { OpenTab, LiveCockpitTab } from "../../types";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import { selectCockpitVisible } from "./uiPrefsSelectors";

export const selectTabsById = (s: RootState) => s.tabs.byId;
export const selectTabsOrder = (s: RootState) => s.tabs.order;
export const selectActiveTabId = (s: RootState) => s.tabs.activeTabId;

export const selectOpenTabs = createSelector(
  [selectTabsById, selectTabsOrder],
  (byId, order) => order.map((id) => byId[id]).filter(Boolean) as OpenTab[],
);

const COCKPIT_MARKER_TAB: LiveCockpitTab = {
  id: LIVE_COCKPIT_TAB_ID,
  path: LIVE_COCKPIT_TAB_ID,
  name: "Cockpit",
  content: "",
  savedContent: "",
  isDirty: false,
  language: "markdown",
  isMarkdown: true,
  isImage: false,
  imageUrl: null,
  isReadOnly: true,
  kind: "live-cockpit" as const,
};

export const selectLiveCockpitTab = createSelector(
  [selectCockpitVisible],
  (visible): LiveCockpitTab | null => (visible ? COCKPIT_MARKER_TAB : null),
);

export const selectVisibleTabs = createSelector(
  [selectOpenTabs, selectLiveCockpitTab],
  (physicalTabs, cockpitTab) => {
    if (!cockpitTab) return physicalTabs;
    const physical = physicalTabs.filter((t) => t.kind !== "live-cockpit");
    return [...physical, cockpitTab];
  },
);

export const selectIsLiveCockpitOpen = selectCockpitVisible;

export const selectActiveTab = createSelector(
  [selectTabsById, selectActiveTabId, selectLiveCockpitTab],
  (byId, activeId, cockpitTab) => {
    if (!activeId) return null;
    return byId[activeId] ?? (cockpitTab && cockpitTab.id === activeId ? cockpitTab : null);
  },
);

export const selectMarkdownModeForTab =
  (tabId: string | null) =>
  (s: RootState): string => {
    if (!tabId) return s.tabs.globalMarkdownMode;
    return s.tabs.markdownModeByTabId[tabId] ?? s.tabs.globalMarkdownMode;
  };
