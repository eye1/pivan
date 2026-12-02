import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHookWithProviders } from "./test-utils";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { useWorkspaceAutoRefresh } from "../features/workspace/hooks/useWorkspaceAutoRefresh";

const { mockLoadWorkspaceFromCurrentDirectory, mockRefreshWorkspaceSummary } = vi.hoisted(() => ({
  mockLoadWorkspaceFromCurrentDirectory: vi.fn(() => ({ type: "workspace/loadFromCurrent/mock" })),
  mockRefreshWorkspaceSummary: vi.fn(() => ({ type: "workspace/refreshSummary/mock" })),
}));

vi.mock("../features/workspace/state/workspaceThunks", () => ({
  loadWorkspaceFromCurrentDirectory: mockLoadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary: mockRefreshWorkspaceSummary,
}));

function setVisibilityState(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    value,
    configurable: true,
  });
}

describe("useWorkspaceAutoRefresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-29T18:00:00Z"));
    mockLoadWorkspaceFromCurrentDirectory.mockClear();
    mockRefreshWorkspaceSummary.mockClear();
    setVisibilityState("visible");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("loads the workspace on mount and refreshes on focus/visible transitions with a throttle", () => {
    renderHookWithProviders(() => useWorkspaceAutoRefresh());

    expect(mockLoadWorkspaceFromCurrentDirectory).toHaveBeenCalledTimes(1);
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-06-29T18:00:02.000Z"));
    act(() => window.dispatchEvent(new Event("focus")));
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-06-29T18:00:02.500Z"));
    act(() => window.dispatchEvent(new Event("focus")));
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-06-29T18:00:03.600Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(2);
  });

  it("ignores hidden visibility changes and removes listeners on unmount", () => {
    const removeWindowListener = vi.spyOn(window, "removeEventListener");
    const removeDocumentListener = vi.spyOn(document, "removeEventListener");
    const { unmount } = renderHookWithProviders(() => useWorkspaceAutoRefresh());

    setVisibilityState("hidden");
    vi.setSystemTime(new Date("2026-06-29T18:00:02.000Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();

    unmount();

    expect(removeWindowListener).toHaveBeenCalledWith("focus", expect.any(Function));
    expect(removeDocumentListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));

    vi.setSystemTime(new Date("2026-06-29T18:00:04.000Z"));
    act(() => window.dispatchEvent(new Event("focus")));
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();
  });

  it("rebinds refresh listeners when selected task context or expanded paths change", () => {
    const addWindowListener = vi.spyOn(window, "addEventListener");
    const removeWindowListener = vi.spyOn(window, "removeEventListener");
    const { store } = renderHookWithProviders(() => useWorkspaceAutoRefresh());

    act(() => {
      store.dispatch(
        selectionSlice.actions.taskOpened({ epicId: "E0007", taskPath: "/ws/epics/E0007/T0417" }),
      );
      store.dispatch(
        workspaceSlice.actions.directoryExpandedStateSynced({
          path: "/ws/epics/E0007",
          isOpen: true,
        }),
      );
    });

    expect(mockLoadWorkspaceFromCurrentDirectory).toHaveBeenCalledTimes(1);
    expect(addWindowListener).toHaveBeenCalledWith("focus", expect.any(Function));
    expect(removeWindowListener).toHaveBeenCalledWith("focus", expect.any(Function));
  });
});
