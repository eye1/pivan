import { useEffect, useState, type ComponentProps } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PiSessionShellProvider, PiSessionsSidebarPane } from "../surfaces/PiSessionPanel";
import {
  usePiSessionShell,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import type { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  piRpcSessionLabelChanged,
} from "../store/slices/harnessSlice";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { sessionConnecting, turnRunning } from "../features/session-interaction/state/piRpcSlice";
import {
  piRpcCloseSession,
  piRpcStartSession,
  piRpcSendInput,
  piRpcSendRaw,
  piRpcSendRawAndWaitForResponse,
} from "../services/piRpc";
import { makeTaskSummary } from "./factories/task";
import { makeEpicSummary } from "./factories/epic";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
  reportDevBridgeResult: vi.fn(async () => undefined),
}));
vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/piRpc")>()),
  piRpcStartSession: vi.fn(async () => 10),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcSendInput: vi.fn(async () => undefined),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => ({
    success: true,
    data: {},
    command: "set_session_name",
    sessionId: "pending",
  })),
}));
// Keep the real provider, keyed harness stack and drafts, replacing only RPC panel IO.
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: (props: ComponentProps<typeof PiHarnessPanel>) => {
    const [mountIdentity] = useState(() => crypto.randomUUID());
    useEffect(() => props.onResponseListenerReady?.(), [props.onResponseListenerReady]);
    return (
      <input
        data-testid={props.sessionId}
        data-mount={mountIdentity}
        value={props.draftText}
        onChange={(event) => props.onDraftTextChange?.(event.target.value)}
      />
    );
  },
}));

afterEach(() => vi.clearAllMocks());

function mountShell() {
  const store = createTestStore();
  store.dispatch(
    summaryRefreshed({
      root: "/fixture",
      epics: [],
      repos: [],
      currentUser: { name: "test", error: null },
    }),
  );
  const register = (id: string, cockpitSessionId: number) =>
    store.dispatch(
      piRpcSessionRegistered({
        rpcSessionId: id,
        cockpitSessionId,
        label: id,
        context:
          id === "b"
            ? {
                taskPath: "/fixture/task",
                taskId: "T0001",
                taskSlug: "test-task",
                runId: null,
                epicId: null,
              }
            : null,
      }),
    );
  register("a", 1);
  register("b", 2);
  register("c", 3);
  let current: PiSessionShellContextValue | undefined;
  function Observe() {
    current = usePiSessionShell();
    return null;
  }
  const view = (showSidebar = true) => (
    <PiSessionShellProvider>
      <Observe />
      {showSidebar ? <PiSessionsSidebarPane /> : null}
    </PiSessionShellProvider>
  );
  const rendered = renderWithProviders(view(), { store });
  const read = () => {
    if (!current) throw new Error("shell not mounted");
    return current;
  };
  return {
    ...rendered,
    store,
    register,
    read,
    view,
    ids: () => read().tabs.map((tab) => tab.sessionId),
  };
}

describe("temporary session order through the connected provider", () => {
  it("keeps selection, Redux, keyed mounts and drafts stable, reconciles facts and resets on provider remount", async () => {
    const f = mountShell();
    act(() => f.read().selectPiSession("b"));
    const input = screen.getByTestId("b");
    fireEvent.change(input, { target: { value: "unsent draft" } });
    const before = f.store.getState();
    const focus = f.read().focusCounter;
    act(() => f.read().reorderPiSession("a", "c", "after"));
    expect(f.ids()).toEqual(["b", "c", "a"]);
    expect(f.store.getState()).toBe(before);
    expect(f.read().effectiveActivePiSessionId).toBe("b");
    expect(f.read().focusCounter).toBe(focus);
    expect(screen.getByTestId("b")).toBe(input);
    expect(input).toHaveValue("unsent draft");
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(piRpcCloseSession).not.toHaveBeenCalled();
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect(piRpcSendRaw).not.toHaveBeenCalled();
    expect(piRpcSendRawAndWaitForResponse).not.toHaveBeenCalled();
    act(() => {
      f.store.dispatch(piRpcSessionLabelChanged({ cockpitSessionId: 2, label: "renamed" }));
      f.store.dispatch(sessionConnecting("b"));
      f.store.dispatch(turnRunning("b"));
      f.store.dispatch(
        summaryRefreshed({
          ...f.store.getState().workspace.summary!,
          currentUser: { name: "updated", error: null },
          epics: [
            makeEpicSummary({
              tasks: [makeTaskSummary({ path: "/fixture/task", progressPercent: 73 })],
            }),
          ],
        }),
      );
      f.register("d", 4);
      f.store.dispatch(piRpcSessionUnregistered(3));
    });
    expect(f.ids()).toEqual(["b", "a", "d"]);
    expect(f.read().tabs[0]).toMatchObject({
      label: "renamed",
      status: "running",
      isActive: true,
      taskProgressPercent: 73,
    });
    f.rerender(f.view(false));
    f.rerender(f.view());
    expect(f.ids()).toEqual(["b", "a", "d"]);
    expect(screen.getByTestId("b")).toBe(input);
    expect(input).toHaveValue("unsent draft");
    act(() => f.read().reorderPiSession("gone", "b", "before"));
    expect(f.ids()).toEqual(["b", "a", "d"]);
    await act(async () => f.read().closePiSession("b"));
    expect(f.ids()).toEqual(["a", "d"]);
    expect(f.read().effectiveActivePiSessionId).toBe("d");
    expect(f.store.getState().harness.liveCockpitSessionId).toBe(4);
    act(() => f.read().reorderPiSession("d", "a", "before"));
    expect(f.ids()).toEqual(["d", "a"]);
    f.unmount();
    let reset: PiSessionShellContextValue | undefined;
    function ObserveReset() {
      reset = usePiSessionShell();
      return null;
    }
    renderWithProviders(
      <PiSessionShellProvider>
        <ObserveReset />
      </PiSessionShellProvider>,
      { store: f.store },
    );
    expect(reset?.tabs.map((tab) => tab.sessionId)).toEqual(["a", "d"]);
  });

  it("appends arrivals before any move and keeps pending rows in position when registered", async () => {
    const f = mountShell();
    let resolveStart!: (id: number) => void;
    vi.mocked(piRpcStartSession).mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          resolveStart = resolve;
        }),
    );
    let pending: string | null = null;
    act(() => {
      pending = f.read().openPiSession({ label: "pending" });
    });
    if (!pending) throw new Error("missing pending ID");
    const pendingId: string = pending;
    expect(f.ids()).toEqual(["a", "b", "c", pendingId]);
    act(() => f.register("d", 4));
    expect(f.ids()).toEqual(["a", "b", "c", pendingId, "d"]);
    act(() => f.read().reorderPiSession(pendingId, "b", "after"));
    const input = screen.getByTestId(pendingId);
    fireEvent.change(input, { target: { value: "pending draft" } });
    await act(async () => resolveStart(10));
    await waitFor(() =>
      expect(f.read().tabs.find((tab) => tab.sessionId === pendingId)?.cockpitSessionId).toBe(10),
    );
    expect(f.ids()).toEqual(["a", "b", pendingId, "c", "d"]);
    expect(screen.getByTestId(pendingId)).toBe(input);
    expect(input).toHaveValue("pending draft");
  });
});
