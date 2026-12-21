import { useEffect, useLayoutEffect, useRef } from "react";
import { handleDevBridgeDiagnostics } from "../app/devBridgeDiagnostics";
import { handleDevBridgeDom } from "../app/devBridgeDom";
import { handleDevBridgeSmoke, handleOtherDevBridgeCommand } from "../app/devBridgeSmoke";
import { handleDevBridgeTabs } from "../app/devBridgeTabs";
import { handleDevBridgeWindow } from "../app/devBridgeWindow";
import {
  onDevBridgeCommand,
  reportDevBridgeResult,
  type DevBridgeCommand,
  type DevBridgeResult,
} from "../services/devBridgeEvents";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { selectActiveTabId, selectOpenTabs } from "../features/editor/state/tabsSelectors";
import { selectSelectedDiffPath } from "../features/git/state/gitSelectors";

export function useDevBridge(kanbanVisible = false) {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const cockpitVisible = useAppSelector(selectCockpitVisible);
  const activeTabId = useAppSelector(selectActiveTabId);
  const openTabs = useAppSelector(selectOpenTabs);
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const piRpcSessions = useAppSelector((state) => state.piRpc.sessions);
  const registeredCockpitSessionIds = useAppSelector((state) => state.harness.piRpcSessionIds);
  const cockpitSessionRecords = useAppSelector((state) => state.sessions.byId);

  const renderingObservation = useRef<AbortController | null>(null);
  const commandHandler = useRef<
    ((command: DevBridgeCommand) => Promise<DevBridgeResult | null>) | null
  >(null);

  useLayoutEffect(() => {
    const diagnostics = {
      activeTabId,
      cockpitVisible,
      selectedDiffPath,
      openTabs,
      piRpcSessions,
      registeredCockpitSessionIds,
      cockpitSessionRecords,
      renderingObservation,
      dispatch,
      store,
    };
    const tabs = { activeTabId, cockpitVisible, kanbanVisible, openTabs, dispatch };
    const smoke = { store, dispatch };
    const handleCommand = async (command: DevBridgeCommand): Promise<DevBridgeResult | null> => {
      switch (command.type) {
        case "open-pi-session":
        case "close-pi-session":
        case "send-pi-input":
          return null;
        case "focus-selector":
        case "press-escape-selector":
        case "press-ctrl-c-selector":
        case "press-enter-selector":
        case "press-arrow-selector":
        case "press-editor-shortcut":
        case "click-selector":
        case "contextmenu-selector":
        case "pointer-selector":
        case "select-text":
        case "set-input-value":
        case "paste-test-image":
        case "scroll-selector":
        case "assert-selector":
        case "assert-text":
        case "wait-for-selector":
        case "wait-for-text":
          return handleDevBridgeDom(command);
        case "get-window-bounds":
        case "set-window-bounds":
        case "request-quit":
        case "close-window":
        case "capture-self":
          return handleDevBridgeWindow(command);
        case "dispatch":
        case "get-state":
        case "get-memory":
        case "get-dom-stats":
        case "get-about-info":
        case "get-rendering-status":
        case "get-bundled-prompt":
        case "open-about":
        case "memory-diagnostic-export":
          return handleDevBridgeDiagnostics(command, diagnostics);
        case "open-cockpit":
        case "toggle-cockpit":
        case "open-pi-auth-dialog":
        case "open-git-diff":
        case "close-active-tab":
        case "close-all-diff-tabs":
          return handleDevBridgeTabs(command, tabs);
        case "workspace-drop-smoke":
        case "scheduler-smoke":
        case "git-background-smoke":
        case "protected-report-smoke":
        case "edit-shortcuts-smoke":
        case "needs-you-click-smoke":
        case "reply-copy-smoke":
        case "kanban-velocity-smoke":
          return handleDevBridgeSmoke(command, smoke);
        default:
          return handleOtherDevBridgeCommand(command, dispatch);
      }
    };

    commandHandler.current = handleCommand;
  }, [
    activeTabId,
    cockpitSessionRecords,
    cockpitVisible,
    dispatch,
    kanbanVisible,
    openTabs,
    piRpcSessions,
    registeredCockpitSessionIds,
    selectedDiffPath,
    store,
  ]);

  useEffect(() => {
    const abortObservation = () => renderingObservation.current?.abort();
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void onDevBridgeCommand((command) => {
      const handleCommand = commandHandler.current;
      if (cancelled || !handleCommand) return;
      void handleCommand(command)
        .then((result) => {
          if (result === null) return;
          void reportDevBridgeResult(command.requestId, result);
        })
        .catch((error: unknown) => {
          void reportDevBridgeResult(command.requestId, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      abortObservation();
      unlisten?.();
    };
  }, []);
}
