import { useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { sidebarWidthChanged } from "../store/slices/uiPrefsSlice";
import { usePanelResize } from "./usePanelResize";
import type { RootState } from "../store/store";

export function useShellLayout() {
  const dispatch = useAppDispatch();
  const sidebarWidth = useAppSelector((s: RootState) => s.uiPrefs.sidebarWidth);

  const workspaceLayoutRef = useRef<HTMLElement | null>(null);

  const { startSidebarResize } = usePanelResize(workspaceLayoutRef, sidebarWidth, (w: number) =>
    dispatch(sidebarWidthChanged(w)),
  );

  return {
    sidebarWidth,
    workspaceLayoutRef,
    startSidebarResize,
  };
}
