import { useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { sidebarWidthChanged, terminalHeightChanged } from "../store/slices/uiPrefsSlice";
import { usePanelResize } from "./usePanelResize";
import type { RootState } from "../store/store";

/**
 * Bundles shell layout state and resize wiring.
 *
 * Returns CSS-variable-ready `sidebarWidth`/`terminalHeight`,
 * the `workspaceLayoutRef` for the main layout container, and
 * `startSidebarResize`/`startTerminalResize` mouse handlers.
 */
export function useShellLayout() {
  const dispatch = useAppDispatch();
  const sidebarWidth = useAppSelector((s: RootState) => s.uiPrefs.sidebarWidth);
  const terminalHeight = useAppSelector((s: RootState) => s.uiPrefs.terminalHeight);
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);

  const { startSidebarResize, startTerminalResize } = usePanelResize(
    workspaceLayoutRef,
    sidebarWidth,
    (w: number) => dispatch(sidebarWidthChanged(w)),
    terminalHeight,
    (h: number) => dispatch(terminalHeightChanged(h)),
  );

  return {
    sidebarWidth,
    terminalHeight,
    workspaceLayoutRef,
    startSidebarResize,
    startTerminalResize,
  };
}
