import { useEffect, useState } from "react";
import {
  FOLLOW_HARNESS_STORAGE_KEY,
  HIDE_DONE_STORAGE_KEY,
  SIDEBAR_VIEW_STORAGE_KEY,
  SIDEBAR_WIDTH_STORAGE_KEY,
  TERMINAL_HEIGHT_STORAGE_KEY,
  type SidebarView,
} from "../types";
import { readStoredBoolean, readStoredNumber, readStoredSidebarView } from "../parsers";

export function useUiPreferences() {
  const [sidebarView, setSidebarView] = useState<SidebarView>(() => readStoredSidebarView());
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, 320));
  const [terminalHeight, setTerminalHeight] = useState<number>(() => readStoredNumber(TERMINAL_HEIGHT_STORAGE_KEY, 260));
  const [followHarness, setFollowHarness] = useState<boolean>(() => readStoredBoolean(FOLLOW_HARNESS_STORAGE_KEY, true));
  const [hideDone, setHideDone] = useState<boolean>(() => readStoredBoolean(HIDE_DONE_STORAGE_KEY, false));

  useEffect(() => { localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, sidebarView); }, [sidebarView]);
  useEffect(() => { localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth)); }, [sidebarWidth]);
  useEffect(() => { localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(terminalHeight)); }, [terminalHeight]);
  useEffect(() => { localStorage.setItem(FOLLOW_HARNESS_STORAGE_KEY, String(followHarness)); }, [followHarness]);
  useEffect(() => { localStorage.setItem(HIDE_DONE_STORAGE_KEY, String(hideDone)); }, [hideDone]);

  return {
    sidebarView,
    setSidebarView,
    sidebarWidth,
    setSidebarWidth,
    terminalHeight,
    setTerminalHeight,
    followHarness,
    setFollowHarness,
    hideDone,
    setHideDone,
  };
}
