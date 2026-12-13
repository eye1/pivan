import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import type { AppDispatch } from "../store/store";
import type { selectOpenTabs } from "../features/editor/state/tabsSelectors";
import { gitDiffTabOpened, userTabClosed } from "../features/editor/state/tabsSlice";
import { userOpenCockpit, userToggleCockpit } from "../features/editor/commands";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";

interface TabsContext {
  activeTabId: string | null;
  cockpitVisible: boolean;
  kanbanVisible: boolean;
  openTabs: ReturnType<typeof selectOpenTabs>;
  dispatch: AppDispatch;
}

export function handleDevBridgeTabs(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "open-cockpit"
        | "toggle-cockpit"
        | "open-pi-auth-dialog"
        | "open-git-diff"
        | "close-active-tab"
        | "close-all-diff-tabs";
    }
  >,
  context: TabsContext,
): DevBridgeResult {
  const { activeTabId, cockpitVisible, kanbanVisible, openTabs, dispatch } = context;
  switch (command.type) {
    case "open-cockpit":
      if (!cockpitVisible || activeTabId !== LIVE_COCKPIT_TAB_ID || kanbanVisible) {
        void dispatch(userOpenCockpit());
      }
      return { ok: true, cockpitVisible: true, cockpitActive: true };
    case "toggle-cockpit":
      void dispatch(userToggleCockpit());
      return { ok: true, toggled: "cockpit" };
    case "open-pi-auth-dialog": {
      window.dispatchEvent(
        new CustomEvent("pivan-dev-bridge-open-pi-auth-dialog", {
          detail: {
            mode: command.mode === "logout" ? "logout" : "login",
            providerRef: command.providerRef,
          },
        }),
      );
      return { ok: true, opened: "pi-auth-dialog" };
    }
    case "open-git-diff": {
      if (!command.path) {
        return fail("open-git-diff requires path");
      }
      dispatch(gitDiffTabOpened({ path: command.path }));
      return { ok: true, path: command.path };
    }
    case "close-active-tab": {
      if (!activeTabId) {
        return { ok: true, closed: 0 };
      }
      dispatch(userTabClosed(activeTabId));
      return { ok: true, closed: 1, tabId: activeTabId };
    }
    case "close-all-diff-tabs": {
      const diffTabIds = openTabs.filter((tab) => tab.kind === "git-diff").map((tab) => tab.id);
      diffTabIds.forEach((tabId) => dispatch(userTabClosed(tabId)));
      return { ok: true, closed: diffTabIds.length, tabIds: diffTabIds };
    }
  }
}
