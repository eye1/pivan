import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import type { OpenTab, LiveCockpitTab } from "../../../shared/editorTabs";
import { EDITOR_EMPTY_TAB_ID, LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { selectCockpitVisible } from "../../../store/selectors/uiPrefsSelectors";

const selectTabsById = (s: RootState) => s.tabs.byId;
const selectTabsOrder = (s: RootState) => s.tabs.order;
const selectEditorViewStateByTabId = (s: RootState) => s.tabs.editorViewStateByTabId;
export const selectActiveTabId = (s: RootState) => s.tabs.activeTabId;
export const selectTabActivationRequestId = (s: RootState) => s.tabs.activationRequestId ?? 0;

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

export const selectVisibleTabs = createSelector(
  [selectOpenTabs, selectCockpitVisible],
  (physicalTabs, cockpitVisible) => {
    const physical = physicalTabs.filter((t) => t.kind !== "live-cockpit");
    return cockpitVisible ? [...physical, COCKPIT_MARKER_TAB] : physical;
  },
);

export const selectActiveTab = createSelector(
  [selectTabsById, selectActiveTabId, selectCockpitVisible],
  (byId, activeId, cockpitVisible) => {
    if (activeId === EDITOR_EMPTY_TAB_ID) return null;
    const activePhysicalTab = activeId ? byId[activeId] : null;
    if (activePhysicalTab) return activePhysicalTab;
    if (activeId === LIVE_COCKPIT_TAB_ID || cockpitVisible) {
      return COCKPIT_MARKER_TAB;
    }
    return null;
  },
);

export const selectActiveTabEditorViewState = createSelector(
  [selectEditorViewStateByTabId, selectActiveTabId],
  (viewStates, activeId) => (activeId ? (viewStates[activeId] ?? null) : null),
);
