import { useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { sidebarWidthChanged, piPanelHeightChanged } from "../store/slices/uiPrefsSlice";
import { usePanelResize } from "./usePanelResize";
import type { RootState } from "../store/store";

/**
 * Bundles shell layout state and resize wiring.
 *
 * Returns CSS-variable-ready `sidebarWidth`/`piPanelHeight`,
 * the `workspaceLayoutRef` for the main layout container, and
 * `startSidebarResize`/`startPiPanelResize` mouse handlers.
 */
export function useShellLayout() {
  const dispatch = useAppDispatch();
  const sidebarWidth = useAppSelector((s: RootState) => s.uiPrefs.sidebarWidth);
  const piPanelHeight = useAppSelector((s: RootState) => s.uiPrefs.piPanelHeight);
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);

  const { startSidebarResize, startPiPanelResize } = usePanelResize(
    workspaceLayoutRef,
    sidebarWidth,
    (w: number) => dispatch(sidebarWidthChanged(w)),
    piPanelHeight,
    (h: number) => dispatch(piPanelHeightChanged(h)),
  );

  return {
    sidebarWidth,
    piPanelHeight,
    workspaceLayoutRef,
    startSidebarResize,
    startPiPanelResize,
  };
}
