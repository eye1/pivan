import { useEffect } from "react";
import type { UnknownAction } from "@reduxjs/toolkit";
import { onDevBridgeCommand } from "../services/devBridgeEvents";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { toggleCockpit } from "../store/thunks/tabsThunks";

export function useDevBridge() {
  const dispatch = useAppDispatch();
  const cockpitVisible = useAppSelector(selectCockpitVisible);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      switch (command.type) {
        case "dispatch": {
          if (!command.action?.type) {
            console.warn("[dev-bridge] dispatch command requires action.type");
            return;
          }
          dispatch(command.action as UnknownAction);
          break;
        }
        case "open-cockpit":
          if (!cockpitVisible) void dispatch(toggleCockpit());
          break;
        case "toggle-cockpit":
          void dispatch(toggleCockpit());
          break;
        case "open-pi-session":
        case "send-pi-input":
          // PiSessionPanel owns Pi tab local state, so these are handled there.
          break;
        default:
          console.warn("[dev-bridge] unknown command", command);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [cockpitVisible, dispatch]);
}
