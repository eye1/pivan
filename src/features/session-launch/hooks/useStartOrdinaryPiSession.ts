import { useCallback } from "react";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { useAppDispatch } from "../../../store/hooks";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
} from "../../../store/slices/uiPrefsSlice";
import { userTabActivated } from "../../editor/state/tabsSlice";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

export type OpenPiSession = PiSessionShellContextValue["openPiSession"];
export type OrdinaryPiSessionOptions = NonNullable<Parameters<OpenPiSession>[0]>;

/** One ordinary-launch landing: Sidebar AI Sessions plus the Cockpit Session tab. */
export function useStartOrdinaryPiSession(
  openPiSession: OpenPiSession,
  hideKanbanBoard?: () => void,
) {
  const dispatch = useAppDispatch();
  return useCallback(
    (options: OrdinaryPiSessionOptions = {}) => {
      hideKanbanBoard?.();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      return openPiSession({ showCockpit: true, ...options });
    },
    [dispatch, hideKanbanBoard, openPiSession],
  );
}
