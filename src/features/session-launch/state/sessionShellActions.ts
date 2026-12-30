import {
  userNavigated,
  userSessionCockpitActivated,
  userTabActivated,
} from "../../editor/state/tabsSlice";
import { sessionDisconnected, sessionRemoved } from "../../session-interaction/state/piRpcSlice";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { selectCockpitVisible } from "../../../store/selectors/uiPrefsSelectors";
import {
  harnessSessionEnded,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
  userPendingPiSessionSelected,
} from "../../../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../../../store/slices/sessionsSlice";
import { cockpitRailPanelSet, userCockpitShown } from "../../../store/slices/uiPrefsSlice";
import type { AppDispatch, RootState } from "../../../store/store";
import { closeSession, type LaunchLifetime } from "../application/index";
import { planPiSessionClose, type PiSessionTabInfo } from "../domain/shellModel";

interface ShellStore {
  getState(): RootState;
  dispatch: AppDispatch;
}

export function selectActivePiSession(state: RootState) {
  return state.harness.pendingPiRpcSessionId ?? selectLivePiRpcSessionId(state);
}

function selectionForTab(tab: PiSessionTabInfo | null) {
  return tab?.cockpitSessionId === null
    ? userPendingPiSessionSelected(tab.sessionId)
    : userLiveSessionChanged(tab?.cockpitSessionId ?? null);
}

export function selectShellSession(
  store: ShellStore,
  tabs: readonly PiSessionTabInfo[],
  sessionId: string,
  showSession: boolean,
  focus: () => void,
) {
  const tab = tabs.find((candidate) => candidate.sessionId === sessionId);
  if (!tab) return;
  const { dispatch, getState } = store;
  const state = getState();
  const alreadySelected =
    selectActivePiSession(state) === sessionId && state.tabs.activeTabId === LIVE_COCKPIT_TAB_ID;
  dispatch(selectionForTab(tab));
  const cockpitVisible = selectCockpitVisible(state);
  if (showSession || !cockpitVisible) dispatch(cockpitRailPanelSet("session"));
  if (!cockpitVisible) dispatch(userCockpitShown());
  dispatch(alreadySelected ? userSessionCockpitActivated() : userTabActivated(LIVE_COCKPIT_TAB_ID));
  focus();
}

interface ShellSessionClosePorts {
  preserveTiming(): Promise<void>;
  clearPresentation(remainingLocalTabs: PiSessionTabInfo[]): void;
  closeNative(): Promise<void>;
  retainSelection?: boolean;
  fallbackSessionId?: string;
  showLatest?(sessionId: string): void;
}

export async function closeShellSession(
  store: ShellStore,
  tabs: { local: PiSessionTabInfo[]; displayed: PiSessionTabInfo[] },
  sessionId: string,
  lifetime: LaunchLifetime | undefined,
  ports: ShellSessionClosePorts,
) {
  const { dispatch, getState } = store;
  const { closingTab, remainingLocalTabs, wasActive, nextActiveTab } = planPiSessionClose(
    sessionId,
    tabs.local,
    tabs.displayed,
    selectActivePiSession(getState()),
  );
  if (!closingTab) return;
  const { cockpitSessionId } = closingTab;
  await closeSession(lifetime, {
    preserveTiming: ports.preserveTiming,
    clearPresentation: () => {
      ports.clearPresentation(remainingLocalTabs);
      if (!wasActive) return;
      if (!ports.retainSelection) {
        dispatch(userNavigated());
        dispatch(selectionForTab(nextActiveTab));
        return;
      }
      const fallback = tabs.displayed.find((tab) => tab.sessionId === ports.fallbackSessionId);
      if (!fallback) return;
      dispatch(selectionForTab(fallback));
      ports.showLatest?.(fallback.sessionId);
    },
    clearFacts: () => {
      if (cockpitSessionId !== null && cockpitSessionId !== undefined) {
        dispatch(harnessSessionEnded({ sessionId: cockpitSessionId }));
        dispatch(cockpitSessionRemoved(cockpitSessionId));
        dispatch(piRpcSessionUnregistered(cockpitSessionId));
      }
      dispatch(sessionDisconnected(sessionId));
      dispatch(sessionRemoved(sessionId));
    },
    closeNative: ports.closeNative,
  });
}
