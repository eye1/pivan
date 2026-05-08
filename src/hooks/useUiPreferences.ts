import { useEffect, useState } from "react";
import {
  COCKPIT_RAIL_EXPANDED_STORAGE_KEY,
  COCKPIT_RAIL_PANEL_STORAGE_KEY,
  HIDE_DONE_STORAGE_KEY,
  SIDEBAR_VIEW_STORAGE_KEY,
  SIDEBAR_WIDTH_STORAGE_KEY,
  TERMINAL_HEIGHT_STORAGE_KEY,
  type SidebarView,
} from "../types";
import { readStoredBoolean, readStoredCockpitRailPanel, readStoredNumber, readStoredSidebarView } from "../parsers";

export function useUiPreferences() {
  const [sidebarView, setSidebarView] = useState<SidebarView>(() => readStoredSidebarView());
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, 320));
  const [terminalHeight, setTerminalHeight] = useState<number>(() => readStoredNumber(TERMINAL_HEIGHT_STORAGE_KEY, 260));
  const [hideDone, setHideDone] = useState<boolean>(() => readStoredBoolean(HIDE_DONE_STORAGE_KEY, false));
  const [isCockpitRailExpanded, setIsCockpitRailExpanded] = useState<boolean>(
    () => readStoredBoolean(COCKPIT_RAIL_EXPANDED_STORAGE_KEY, false),
  );
  const [activeCockpitRailPanel, setActiveCockpitRailPanel] = useState<"checklist" | "trace" | "review">(
    () => readStoredCockpitRailPanel(),
  );

  useEffect(() => { localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, sidebarView); }, [sidebarView]);
  useEffect(() => { localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth)); }, [sidebarWidth]);
  useEffect(() => { localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(terminalHeight)); }, [terminalHeight]);
  useEffect(() => { localStorage.setItem(HIDE_DONE_STORAGE_KEY, String(hideDone)); }, [hideDone]);
  useEffect(() => { localStorage.setItem(COCKPIT_RAIL_EXPANDED_STORAGE_KEY, String(isCockpitRailExpanded)); }, [isCockpitRailExpanded]);
  useEffect(() => { localStorage.setItem(COCKPIT_RAIL_PANEL_STORAGE_KEY, activeCockpitRailPanel); }, [activeCockpitRailPanel]);

  return {
    sidebarView,
    setSidebarView,
    sidebarWidth,
    setSidebarWidth,
    terminalHeight,
    setTerminalHeight,
    hideDone,
    setHideDone,
    isCockpitRailExpanded,
    setIsCockpitRailExpanded,
    activeCockpitRailPanel,
    setActiveCockpitRailPanel,
  };
}
