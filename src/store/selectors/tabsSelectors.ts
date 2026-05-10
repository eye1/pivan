import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { OpenTab, LiveCockpitTab } from "../../types";
import { LIVE_COCKPIT_TAB_ID } from "../../types";

export const selectTabsById = (s: RootState) => s.tabs.byId;
export const selectTabsOrder = (s: RootState) => s.tabs.order;
export const selectActiveTabId = (s: RootState) => s.tabs.activeTabId;

/** Physical tabs only — tabs that live in `tabs.byId`. */
export const selectOpenTabs = createSelector(
  [selectTabsById, selectTabsOrder],
  (byId, order) => order.map((id) => byId[id]).filter(Boolean) as OpenTab[],
);

// ---------------------------------------------------------------------------

/**
 * Synthetic cockpit tab — derived from session + selection state.
 * Returns null when no cockpit should be visible (no selected task or
 * live session inactive).
 */
export const selectLiveCockpitTab = createSelector(
  [
    (s: RootState) => s.harness.liveTerminalSessionId,
    (s: RootState) => s.harness.sessionStatuses,
    (s: RootState) => s.sessions.byId,
  ],
  (liveSid, sessionStatuses, sessionsById): LiveCockpitTab | null => {
    if (liveSid === null) return null;
    // Show cockpit if any session has an agent running (singleton panel
    // persists across session switches) OR current session has a task.
    const anyAgentRunning = Object.keys(sessionStatuses).length > 0;
    const hasTask = (sessionsById[liveSid]?.taskPath ?? null) !== null;
    if (!anyAgentRunning && !hasTask) return null;

    const session = sessionsById[liveSid];
    const taskPath = session?.taskPath ?? null;

    return {
      id: LIVE_COCKPIT_TAB_ID,
      path: taskPath ?? LIVE_COCKPIT_TAB_ID,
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
      cockpitTaskPath: taskPath ?? undefined,
      cockpitChecklistPath: session?.cockpitChecklistPath ?? undefined,
      cockpitChecklistContent: session?.cockpitChecklistContent ?? "",
      cockpitTracePath: session?.cockpitTracePath ?? undefined,
      cockpitTraceContent: session?.cockpitTraceContent ?? undefined,
    };
  },
);

/**
 * Visible tabs = physical tabs + optional virtual cockpit.
 * Cockpit always appends last so it doesn't shift physical tab order.
 */
export const selectVisibleTabs = createSelector(
  [selectOpenTabs, selectLiveCockpitTab],
  (physicalTabs, cockpitTab) =>
    cockpitTab ? [...physicalTabs, cockpitTab] : physicalTabs,
);

/**
 * Whether a live cockpit is open — physical tab OR virtual cockpit.
 */
export const selectIsLiveCockpitOpen = createSelector(
  [selectTabsById, selectLiveCockpitTab],
  (byId, cockpitTab) =>
    Object.values(byId).some((t) => t.kind === "live-cockpit") || cockpitTab !== null,
);

/**
 * Active tab — resolves from physical tabs first, falls back to virtual
 * cockpit (T056). This supports tabActivated(LIVE_COCKPIT_TAB_ID) even
 * though the cockpit no longer lives in tabs.byId.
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
