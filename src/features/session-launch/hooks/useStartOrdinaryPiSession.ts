import { useCallback } from "react";
import { useAppStore } from "../../../store/hooks";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
} from "../../../store/slices/uiPrefsSlice";
import {
  captureSessionLaunchFocus,
  userSessionCockpitActivated,
} from "../../editor/state/tabsSlice";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

export type OpenPiSession = PiSessionShellContextValue["openPiSession"];
export type OrdinaryPiSessionOptions = NonNullable<Parameters<OpenPiSession>[0]>;

export function useStartOrdinaryPiSession(
  openPiSession: OpenPiSession,
  hideKanbanBoard?: () => void,
) {
  const { dispatch, getState } = useAppStore();
  return useCallback(
    (options: OrdinaryPiSessionOptions = {}, { keepSidebarView = false } = {}) => {
      const canLand = options.canLand ?? captureSessionLaunchFocus(dispatch, getState);
      if (canLand()) {
        hideKanbanBoard?.();
        if (!keepSidebarView) dispatch(sidebarViewChanged("pi-sessions"));
        dispatch(cockpitRailPanelSet("session"));
        dispatch(userCockpitShown());
        dispatch(userSessionCockpitActivated());
      }
      return openPiSession({ showCockpit: true, ...options, canLand });
    },
    [dispatch, getState, hideKanbanBoard, openPiSession],
  );
}
