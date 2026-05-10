import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { OpenTab, LiveCockpitTab } from "../../types";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import { selectCockpitVisible } from "./uiPrefsSelectors";

export const selectTabsById = (s: RootState) => s.tabs.byId;
export const selectTabsOrder = (s: RootState) => s.tabs.order;
export const selectActiveTabId = (s: RootState) => s.tabs.activeTabId;

/** Physical tabs only — tabs that live in `tabs.byId`. */
export const selectOpenTabs = createSelector(
  [selectTabsById, selectTabsOrder],
  (byId, order) => order.map((id) => byId[id]).filter(Boolean) as OpenTab[],
);

// ---------------------------------------------------------------------------
// T057 COCKPIT_MARKER_TAB — slim marker for the virtual cockpit tab.
// No content fields (content comes from sessionsSlice via cockpitSelectors).
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// T057 — cockpit visibility is now a user-driven boolean (uiPrefsSlice).
// Harness events never touch it. The marker tab has NO content fields —
// content is read from sessionsSlice via cockpitSelectors.
// ---------------------------------------------------------------------------

export const selectLiveCockpitTab = createSelector(
  [selectCockpitVisible],
  (visible): LiveCockpitTab | null => (visible ? COCKPIT_MARKER_TAB : null),
);

/**
 * Visible tabs = physical tabs + optional virtual cockpit.
 * Cockpit always appends last so it doesn't shift physical tab order.
 * Defensive: filters any stray physical live-cockpit tabs (none should exist post-T057).
 */
export const selectVisibleTabs = createSelector(
  [selectOpenTabs, selectLiveCockpitTab],
  (physicalTabs, cockpitTab) => {
    if (!cockpitTab) return physicalTabs;
    const physical = physicalTabs.filter((t) => t.kind !== "live-cockpit");
    return [...physical, cockpitTab];
  },
);

/**
 * T057 — cockpit open state is just the visibility flag.
 * No physical live-cockpit tabs exist in tabs.byId post-T057.
 */
export const selectIsLiveCockpitOpen = selectCockpitVisible;

/**
 * Active tab — resolves from physical tabs first, falls back to virtual
 * cockpit (T056 → T057). This supports tabActivated(LIVE_COCKPIT_TAB_ID)
 * even though the cockpit no longer lives in tabs.byId.
 */
export const selectActiveTab = createSelector(
  [selectTabsById, selectActiveTabId, selectLiveCockpitTab],
  (byId, activeId, cockpitTab) => {
    if (!activeId) return null;
    return byId[activeId] ?? (cockpitTab && cockpitTab.id === activeId ? cockpitTab : null);
  },
);

export const selectMarkdownModeForTab = (tabId: string | null) =>
  (s: RootState): string => {
    if (!tabId) return s.tabs.globalMarkdownMode;
    return s.tabs.markdownModeByTabId[tabId] ?? s.tabs.globalMarkdownMode;
  };
