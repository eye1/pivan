import { useCallback } from "react";
import type { SidebarView } from "../types";
import type { CockpitRailPanel } from "../store/slices/uiPrefsSlice";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  sidebarViewChanged, sidebarWidthChanged, terminalHeightChanged,
  hideDoneToggled, cockpitRailExpandedSet, cockpitRailPanelSet,
} from "../store/slices/uiPrefsSlice";
import type { RootState } from "../store/store";

export function useUiPreferences() {
  const dispatch = useAppDispatch();
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const sidebarWidth = useAppSelector((s: RootState) => s.uiPrefs.sidebarWidth);
  const terminalHeight = useAppSelector((s: RootState) => s.uiPrefs.terminalHeight);
  const hideDone = useAppSelector((s: RootState) => s.uiPrefs.hideDone);
  const isCockpitRailExpanded = useAppSelector((s: RootState) => s.uiPrefs.isCockpitRailExpanded);
  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);

  return {
    sidebarView,
    setSidebarView: useCallback((v: SidebarView | ((prev: SidebarView) => SidebarView)) => {
      const resolved = typeof v === "function" ? v(sidebarView) : v;
      dispatch(sidebarViewChanged(resolved));
    }, [dispatch, sidebarView]),
    sidebarWidth,
    setSidebarWidth: useCallback((w: number | ((prev: number) => number)) => {
      const resolved = typeof w === "function" ? w(sidebarWidth) : w;
      dispatch(sidebarWidthChanged(resolved));
    }, [dispatch, sidebarWidth]),
    terminalHeight,
    setTerminalHeight: useCallback((h: number | ((prev: number) => number)) => {
      const resolved = typeof h === "function" ? h(terminalHeight) : h;
      dispatch(terminalHeightChanged(resolved));
    }, [dispatch, terminalHeight]),
    hideDone,
    setHideDone: useCallback((v: boolean | ((prev: boolean) => boolean)) => {
      if (typeof v === "function") v = (v as (prev: boolean) => boolean)(hideDone);
      if (v !== hideDone) dispatch(hideDoneToggled());
    }, [dispatch, hideDone]),
    isCockpitRailExpanded,
    setIsCockpitRailExpanded: useCallback((v: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof v === "function" ? v(isCockpitRailExpanded) : v;
      dispatch(cockpitRailExpandedSet(resolved));
    }, [dispatch, isCockpitRailExpanded]),
    activeCockpitRailPanel,
    setActiveCockpitRailPanel: useCallback((p: React.SetStateAction<CockpitRailPanel>) => {
      const resolved = typeof p === "function" ? p(activeCockpitRailPanel) : p;
      dispatch(cockpitRailPanelSet(resolved));
    }, [dispatch, activeCockpitRailPanel]),
  };
}
