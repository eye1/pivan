import { fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { NotificationBanner } from "../components/NotificationBanner";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { PiSessionSelectionContext } from "../features/session-launch/hooks/usePiSessionShell";
import { notificationPush } from "../store/slices/uiPrefsSlice";

describe("background creator notification", () => {
  it("offers a keyboard-accessible Open gesture without selecting on arrival", () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded({ root: "/workspace", epics: [], repos: [] }));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 42,
        rpcSessionId: "creator",
        label: "Create task",
      }),
    );
    const notification = {
      id: "created",
      type: "info" as const,
      message: "Creator ready",
      openCreator: { workspaceRoot: "/workspace", rpcSessionId: "creator", cockpitSessionId: 42 },
    };
    store.dispatch(notificationPush(notification));
    const selectSession = vi.fn(() => store.dispatch(userLiveSessionChanged(42)));
    render(
      <Provider stabilityCheck="always" store={store}>
        <PiSessionSelectionContext.Provider value={selectSession}>
          <NotificationBanner notification={notification} onViewDetails={vi.fn()} />
        </PiSessionSelectionContext.Provider>
      </Provider>,
    );
    expect(store.getState().harness.liveCockpitSessionId).not.toBe(42);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(store.getState().harness.liveCockpitSessionId).toBe(42);
    expect(selectSession).toHaveBeenCalledWith("creator", { showSession: true });
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Dismiss notification" })).toBeTruthy();
  });
});
