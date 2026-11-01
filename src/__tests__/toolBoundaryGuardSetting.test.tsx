import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { TaskCockpitHeader } from "../features/cockpit/ui/TaskCockpitShell";
import { SessionToolBoundaryGuard } from "../features/session-interaction/ui/SessionToolBoundaryGuard";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { applyToolBoundaryGuard } from "../store/thunks/toolBoundaryGuardThunks";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";

const { publish, read } = vi.hoisted(() => ({ publish: vi.fn(), read: vi.fn() }));
vi.mock("../services/toolBoundaryGuard", () => ({
  setToolBoundaryGuardEnabled: publish,
  getToolBoundaryGuardEnabled: read,
}));
vi.mock("../services/piRpc", () => ({
  piRpcGetConfigControls: vi.fn(async () => ({ settings: {} })),
  piRpcSetConfigControl: vi.fn(),
  piRpcGetAvailableModelsSnapshot: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/worktrees" })),
}));

beforeEach(() => {
  localStorage.clear();
  publish.mockReset().mockImplementation(async (_sessionId, enabled) => enabled);
  read.mockReset().mockResolvedValue(true);
});

function connectedStore() {
  const store = createTestStore();
  for (const [sessionId, cockpitSessionId] of [
    ["A", 1],
    ["B", 2],
  ] as const) {
    store.dispatch(piRpcSlice.actions.sessionConnecting(sessionId));
    store.dispatch(piRpcSlice.actions.sessionConnected(sessionId));
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sessionId }),
    );
  }
  return store;
}
function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const control = (sessionId = "A", cockpitSessionId = 1) => (
  <TaskCockpitHeader
    epic={null}
    task={null}
    isPlanning={false}
    sessionControl={
      <SessionToolBoundaryGuard sessionId={sessionId} cockpitSessionId={cockpitSessionId} />
    }
  />
);

describe("session tool-boundary guard", () => {
  it("ignores legacy saved false and removes the Settings control", () => {
    localStorage.setItem("pivan.tool-boundary-guard-enabled", "false");
    expect(uiPrefsSlice.getInitialState()).not.toHaveProperty("toolBoundaryGuardEnabled");
    renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store: createTestStore() });
    expect(screen.queryByRole("checkbox", { name: "Tool-boundary guard" })).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(localStorage.getItem("pivan.tool-boundary-guard-enabled")).toBe("false");
  });

  it("places a checkbox after the title even for taskless sessions, with focus help and no visible label", async () => {
    const store = connectedStore();
    const view = renderWithProviders(control(), { store });
    const toggle = screen.getByRole("checkbox", { name: "Tool-boundary guard" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(screen.getByText("No live task")).toBeInTheDocument();
    expect(view.container.querySelector(".task-cockpit-header")?.lastElementChild).toHaveClass(
      "session-tool-boundary-guard",
    );
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      /this session.*next tool call.*macOS privacy prompts.*other policies.*start or resume; not saved/,
    );
    fireEvent.focus(toggle);
    expect(
      await screen.findByText(/Tool-boundary guard: blocks/, { selector: ".status-details-line" }),
    ).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(publish).toHaveBeenCalledWith("A", false);
    expect(localStorage.getItem("pivan.tool-boundary-guard-enabled")).toBeNull();
  });

  it("serializes A while allowing B and commits only native confirmation", async () => {
    const store = connectedStore();
    await store.dispatch(applyToolBoundaryGuard("A", 1));
    const pending = deferred();
    publish.mockReturnValueOnce(pending.promise);
    const first = store.dispatch(applyToolBoundaryGuard("A", 1, false));
    await store.dispatch(applyToolBoundaryGuard("A", 1, true));
    await store.dispatch(applyToolBoundaryGuard("B", 2, true));
    expect(publish.mock.calls).toEqual([
      ["A", false],
      ["B", true],
    ]);
    expect(store.getState().piRpc.sessions.A.toolBoundaryGuard?.enabled).toBe(true);
    pending.resolve(false);
    await first;
    expect(store.getState().piRpc.sessions.A.toolBoundaryGuard?.enabled).toBe(false);
    expect(store.getState().piRpc.sessions.B.toolBoundaryGuard?.enabled).toBe(true);
  });

  it("retains confirmed state on failure with explicit desired-value retry", async () => {
    const store = connectedStore();
    renderWithProviders(control(), { store });
    const toggle = screen.getByRole("checkbox", { name: "Tool-boundary guard" });
    await waitFor(() => expect(toggle).toBeEnabled());
    publish.mockRejectedValueOnce(new Error("publication failed"));
    fireEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("publication failed");
    expect(toggle).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Retry guard update" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(publish).toHaveBeenLastCalledWith("A", false);
    expect(toggle).not.toBeChecked();
  });

  it.each(["removed", "reconnected", "disconnected", "remapped"])(
    "rejects a stale success after %s",
    async (change) => {
      const store = connectedStore();
      const pending = deferred();
      publish.mockReturnValueOnce(pending.promise);
      const first = store.dispatch(applyToolBoundaryGuard("A", 1, false));
      if (change === "removed") store.dispatch(piRpcSlice.actions.sessionRemoved("A"));
      if (change === "disconnected") store.dispatch(piRpcSlice.actions.sessionDisconnected("A"));
      if (change === "reconnected") {
        store.dispatch(piRpcSlice.actions.sessionRemoved("A"));
        store.dispatch(piRpcSlice.actions.sessionConnecting("A"));
        store.dispatch(piRpcSlice.actions.sessionConnected("A"));
      }
      if (change === "remapped")
        store.dispatch(
          harnessSlice.actions.piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "B" }),
        );
      pending.resolve(false);
      await first;
      expect(store.getState().piRpc.sessions.A?.toolBoundaryGuard?.enabled).not.toBe(false);
      expect(store.getState().piRpc.sessions.B.toolBoundaryGuard).toBeUndefined();
      if (change === "removed") expect(store.getState().piRpc.sessions.A).toBeUndefined();
    },
  );

  it("A to B to A retains each native value without writes on selection or task changes", async () => {
    const values: Record<string, boolean> = { A: true, B: true };
    read.mockImplementation(async (id) => values[id]);
    publish.mockImplementation(async (id, enabled) => (values[id] = enabled));
    const store = connectedStore();
    const view = renderWithProviders(control(), { store });
    const toggle = screen.getByRole("checkbox", { name: "Tool-boundary guard" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    view.rerender(control("B", 2));
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toBeChecked();
    view.rerender(control());
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("unknown/connecting/disconnected and foreign targets never issue writes", async () => {
    const store = connectedStore();
    store.dispatch(piRpcSlice.actions.sessionConnecting("A"));
    await store.dispatch(applyToolBoundaryGuard("A", 1, false));
    await store.dispatch(applyToolBoundaryGuard("missing", 1, false));
    await store.dispatch(applyToolBoundaryGuard("B", 1, false));
    store.dispatch(piRpcSlice.actions.sessionDisconnected("B"));
    await store.dispatch(applyToolBoundaryGuard("B", 2, false));
    expect(publish).not.toHaveBeenCalled();
  });
});
