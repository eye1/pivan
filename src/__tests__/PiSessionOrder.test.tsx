import { useEffect, useState, type ComponentProps } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
import { taskRemembered } from "../store/slices/sessionsSlice";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { sessionConnecting, turnRunning } from "../features/session-interaction/state/piRpcSlice";
import {
  piRpcCloseSession,
  piRpcStartSession,
  piRpcSendInput,
  piRpcSendRaw,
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
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: (props: ComponentProps<typeof PiHarnessPanel>) => {
    const [mountIdentity] = useState(() => crypto.randomUUID());
    const { onResponseListenerReady } = props;
    useEffect(() => onResponseListenerReady?.(), [onResponseListenerReady]);
    return (
      <input
        data-testid={props.sessionId}
        data-mount={mountIdentity}
        data-focus={props.focusCounter}
        value={props.draftText}
        onChange={(event) => props.onDraftTextChange?.(event.target.value)}
      />
    );
  },
}));
afterEach(() => vi.clearAllMocks());

function openSessions() {
  return within(screen.getByRole("tabpanel", { name: "Open" }));
}

function mountShell() {
  const store = createTestStore();
  const tasks = ["T0003", "T0284", "T1633"].map((id) =>
    makeTaskSummary({ id, path: `/fixture/${id}`, progressPercent: 73 }),
  );
  store.dispatch(
    summaryRefreshed({
      root: "/fixture",
      epics: [makeEpicSummary({ id: "E0002", tasks }), makeEpicSummary({ id: "E0010", tasks: [] })],
      repos: [],
      currentUser: { name: "test", error: null },
    }),
  );
  const register = (id: string, cockpitSessionId: number, taskId?: string) =>
    store.dispatch(
      piRpcSessionRegistered({
        rpcSessionId: id,
        cockpitSessionId,
        label: id,
        context: taskId
          ? {
              taskPath: `/fixture/${taskId}`,
              taskId,
              taskSlug: "test",
              runId: null,
              epicId: "E0002",
            }
          : null,
      }),
    );
  register("a", 1, "T1633");
  register("b", 2, "T0284");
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
  const assign = (sessionId: number, taskId: string) =>
    store.dispatch(taskRemembered({ sessionId, taskPath: `/fixture/${taskId}` }));
  return {
    ...rendered,
    store,
    register,
    read,
    view,
    assign,
    ids: () => read().tabs.map((tab) => tab.sessionId),
  };
}

describe("stable automatic placement through the real provider", () => {
  it("refreshes displayed group slugs from the current workspace without changing placement", () => {
    const f = mountShell();
    const update = (root: string, slug: string) =>
      act(() =>
        f.store.dispatch(
          summaryRefreshed({
            root,
            epics: [
              makeEpicSummary({
                id: "E0002",
                slug,
                tasks: ["T0003", "T0284", "T1633"].map((id) =>
                  makeTaskSummary({ id, path: `/fixture/${id}`, progressPercent: 73 }),
                ),
              }),
            ],
            repos: [],
            currentUser: { name: "test", error: null },
          }),
        ),
      );
    update("/fixture", "first-slug");
    expect(screen.getByRole("heading", { name: "E0002 · first-slug" })).toBeTruthy();
    expect(f.ids()).toEqual(["b", "a", "c"]);
    update("/fixture", "refreshed-slug");
    expect(screen.getByRole("heading", { name: "E0002 · refreshed-slug" })).toBeTruthy();
    update("/other-workspace", "different-workspace");
    expect(screen.getByRole("heading", { name: "E0002 · different-workspace" })).toBeTruthy();
    expect(screen.queryByText("E0002 · refreshed-slug")).toBeNull();
    expect(f.ids()).toEqual(["b", "a", "c"]);
  });

  it("sorts semantic keys only, preserving selection, drafts, mounts, focus and live status", () => {
    const f = mountShell();
    expect(f.ids()).toEqual(["b", "a", "c"]);
    act(() => f.read().selectPiSession("b"));
    const input = screen.getByTestId("b");
    fireEvent.change(input, { target: { value: "unsent draft" } });
    const focus = input.getAttribute("data-focus");
    expect(focus).not.toBeNull();
    act(() => {
      f.store.dispatch(
        piRpcSessionLabelChanged({
          cockpitSessionId: 2,
          label: "Epic assistant · E0010 · cosmetic",
        }),
      );
      f.store.dispatch(sessionConnecting("b"));
      f.store.dispatch(turnRunning("b"));
      f.assign(1, "T0003");
    });
    expect(f.ids()).toEqual(["a", "b", "c"]);
    expect(openSessions().getByRole("tab", { selected: true })).toHaveAttribute(
      "data-pi-session-id",
      "b",
    );
    expect(input).toHaveAttribute("data-focus", focus);
    expect(screen.getByTestId("b")).toBe(input);
    expect(input).toHaveValue("unsent draft");
    expect(f.read().tabs.find((tab) => tab.sessionId === "b")).toMatchObject({
      status: "running",
      taskProgressPercent: 73,
      groupId: "E0002",
    });
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(piRpcCloseSession).not.toHaveBeenCalled();
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect(piRpcSendRaw).not.toHaveBeenCalled();
  });

  it.each(["select", "close", "close with focus on a surviving row"])(
    "releases queued placement on pointer leave after %s",
    async (action) => {
      const f = mountShell();
      const list = openSessions().getByRole("tablist");
      const [b, a] = openSessions().getAllByRole("tab");
      const closing = action !== "select";
      if (closing) act(() => f.read().selectPiSession("b"));
      const target = closing ? within(b).getByRole("button") : b;
      fireEvent.pointerEnter(list);
      act(() => {
        f.assign(1, "T0003");
        f.register("d", 4, "T0003");
        f.store.dispatch(piRpcSessionLabelChanged({ cockpitSessionId: 1, label: "Renamed a" }));
        f.store.dispatch(sessionConnecting("a"));
        f.store.dispatch(turnRunning("a"));
        target.focus();
      });
      expect(f.ids()).toEqual(["b", "a", "c", "d"]);
      expect(f.read().tabs.find((tab) => tab.sessionId === "d")?.groupId).toBeNull();
      expect(a).toHaveAccessibleName("Renamed a running");
      expect(a).toHaveAccessibleDescription("Implementation task · Task checklist progress: 73%");
      fireEvent.pointerDown(target, { pointerId: 1 });
      fireEvent.pointerUp(target, { pointerId: 1 });
      fireEvent.click(target);
      await waitFor(() =>
        expect(f.ids()).toEqual(closing ? ["a", "c", "d"] : ["b", "a", "c", "d"]),
      );
      const selectedId = closing ? "a" : "b";
      const input = screen.getByTestId(selectedId);
      fireEvent.change(input, { target: { value: "unsent draft" } });
      const focus = input.getAttribute("data-focus");
      if (action === "close with focus on a surviving row") a.focus();
      const activeElement = document.activeElement;
      fireEvent.pointerLeave(list);
      expect(f.ids()).toEqual(closing ? ["a", "d", "c"] : ["a", "d", "b", "c"]);
      expect(openSessions().getAllByRole("tab")[0]).toBe(a);
      expect(openSessions().getByRole("tab", { selected: true })).toHaveAttribute(
        "data-pi-session-id",
        selectedId,
      );
      expect(screen.getByTestId(selectedId)).toBe(input);
      expect(input).toHaveValue("unsent draft");
      expect(input.getAttribute("data-focus")).toBe(focus);
      expect(document.activeElement).toBe(activeElement);
      if (closing) expect(piRpcCloseSession).toHaveBeenCalledExactlyOnceWith("b");
      else expect(piRpcCloseSession).not.toHaveBeenCalled();
    },
  );

  it("does not hold or trigger placement on focus or keyboard navigation outside hover", () => {
    const f = mountShell();
    const [b, a] = openSessions().getAllByRole("tab");
    const close = within(b).getByRole("button");
    act(() => close.focus());
    fireEvent.keyDown(close, { key: " " });
    expect(f.ids()).toEqual(["b", "a", "c"]);
    act(() => f.assign(1, "T0003"));
    expect(f.ids()).toEqual(["a", "b", "c"]);
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab" });
    act(() => a.focus());
    expect(f.ids()).toEqual(["a", "b", "c"]);
    expect(piRpcCloseSession).not.toHaveBeenCalled();
  });

  it.each(["pointerUp", "pointerCancel"] as const)(
    "holds a press across pointer leave and flushes on outside %s",
    (endPress) => {
      const f = mountShell();
      const list = openSessions().getByRole("tablist");
      const [b] = openSessions().getAllByRole("tab");
      fireEvent.pointerEnter(list);
      fireEvent.pointerDown(b, { pointerId: 1 });
      act(() => f.assign(1, "T0003"));
      fireEvent.pointerLeave(list);
      expect(f.ids()).toEqual(["b", "a", "c"]);
      fireEvent[endPress](document.body, { pointerId: 1 });
      expect(f.ids()).toEqual(["a", "b", "c"]);
    },
  );

  it("current assignment wins over launch fallback, including stale identities; hidden list does not remount drafts", () => {
    const f = mountShell();
    act(() => f.assign(2, "missing"));
    expect(f.ids()).toEqual(["a", "b", "c"]);
    expect(f.read().tabs.find((tab) => tab.sessionId === "b")?.groupId).toBeNull();
    const input = screen.getByTestId("b");
    f.rerender(f.view(false));
    f.rerender(f.view());
    expect(screen.getByTestId("b")).toBe(input);
    act(() => f.store.dispatch(piRpcSessionUnregistered(1)));
    expect(f.ids()).toEqual(["b", "c"]);
  });

  it("groups compact registered creators from explicit launch intent, preserving identity through rename and close", async () => {
    const f = mountShell();
    act(() => {
      f.store.dispatch(
        piRpcSessionRegistered({
          rpcSessionId: "guided-create-task-compact",
          cockpitSessionId: 11,
          label: "Create task · general task",
          launchIdentity: { role: "creator", epicId: "E0002" },
        }),
      );
      f.store.dispatch(
        piRpcSessionRegistered({
          rpcSessionId: "guided-create-task-unknown",
          cockpitSessionId: 12,
          label: "Create task · general task",
        }),
      );
    });
    expect(f.ids()).toEqual([
      "guided-create-task-compact",
      "b",
      "a",
      "guided-create-task-unknown",
      "c",
    ]);
    expect(
      f.read().tabs.find((tab) => tab.sessionId === "guided-create-task-compact"),
    ).toMatchObject({ groupId: "E0002", taskProgressPercent: null });
    expect(
      f.read().tabs.find((tab) => tab.sessionId === "guided-create-task-unknown")?.groupId,
    ).toBeNull();
    act(() => f.read().selectPiSession("b"));
    const input = screen.getByTestId("b");
    fireEvent.change(input, { target: { value: "retained draft" } });
    act(() =>
      f.store.dispatch(
        piRpcSessionLabelChanged({
          cockpitSessionId: 11,
          label: "Create task · T0003 · published",
        }),
      ),
    );
    expect(openSessions().getByRole("tab", { selected: true })).toHaveAttribute(
      "data-pi-session-id",
      "b",
    );
    expect(input).toHaveValue("retained draft");
    expect(f.read().tabs[0]).toMatchObject({
      sessionId: "guided-create-task-compact",
      label: "Create task · T0003 · published",
      groupId: "E0002",
    });
    await act(async () => f.read().closePiSession("guided-create-task-compact"));
    expect(piRpcCloseSession).toHaveBeenCalledWith("guided-create-task-compact");
    expect(f.store.getState().harness.piRpcSessionLaunchIdentityByCockpitId[11]).toBeUndefined();
    expect(openSessions().getByRole("tab", { selected: true })).toHaveAttribute(
      "data-pi-session-id",
      "b",
    );
  });

  it("keeps a pending epic launch's role/epic across registration and cosmetic rename", async () => {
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
      pending = f.read().openPiSession({
        label: "Epic assistant",
        launchIdentity: { role: "epic", epicId: "E0002" },
        shellContext: { epicId: "E0002" },
      });
    });
    const pendingId = String(pending);
    expect(f.ids()[0]).toBe(pendingId);
    const input = screen.getByTestId(pendingId);
    fireEvent.change(input, { target: { value: "pending draft" } });
    await act(async () => resolveStart(10));
    await waitFor(() =>
      expect(f.read().tabs.find((tab) => tab.sessionId === pendingId)?.cockpitSessionId).toBe(10),
    );
    act(() =>
      f.store.dispatch(
        piRpcSessionLabelChanged({ cockpitSessionId: 10, label: "cosmetic rename" }),
      ),
    );
    expect(f.ids()[0]).toBe(pendingId);
    expect(screen.getByTestId(pendingId)).toBe(input);
    expect(input).toHaveValue("pending draft");
    await act(async () => f.read().closePiSession(pendingId));
    expect(f.ids()).toEqual(["b", "a", "c"]);
    expect(openSessions().getByRole("tab", { selected: true })).toHaveAttribute(
      "data-pi-session-id",
      "b",
    );
    expect(f.store.getState().harness.liveCockpitSessionId).toBe(2);
  });
});
