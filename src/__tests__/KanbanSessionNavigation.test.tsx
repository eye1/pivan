import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KanbanCardView } from "../features/kanban/ui/KanbanCardView";
import {
  PiSessionShellProvider,
  PiSessionHarnessDock,
  PiSessionsSidebarPane,
} from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  agentIdle,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  turnRunning,
  turnIdle,
  sessionDisconnected,
} from "../features/session-interaction/state/piRpcSlice";
import { cockpitRailPanelSet, userCockpitShown } from "../store/slices/uiPrefsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

const { lifecycle } = vi.hoisted(() => ({ lifecycle: vi.fn() }));
vi.mock("../services/piRpc", () => ({
  piRpcStartSession: lifecycle,
  piRpcCloseSession: lifecycle,
  piRpcSendRaw: lifecycle,
  piRpcSendInput: lifecycle,
  piRpcSendRawAndWaitForResponse: lifecycle,
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
}));
// Keep the real shell, portal, stack and active-session projection; isolate transport UI.
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: ({ sessionId }: { sessionId: string }) => <div>{sessionId} transcript</div>,
}));

function ContextProbe({
  onReady,
}: {
  onReady: (select: ReturnType<typeof usePiSessionShell>["selectPiSession"]) => void;
}) {
  const { selectPiSession } = usePiSessionShell();
  onReady(selectPiSession);
  return null;
}

function setup(status = "running", link = "recorded cockpit:9", visible = true) {
  lifecycle.mockClear();
  const store = createTestStore();
  for (const [cockpitSessionId, rpcSessionId] of [
    [9, "recorded"],
    [10, "manual"],
  ] as const) {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId }));
    store.dispatch(agentIdle({ sessionId: cockpitSessionId, now: 1 }));
    store.dispatch(sessionConnecting(rpcSessionId));
    store.dispatch(sessionConnected(rpcSessionId));
    store.dispatch(status === "idle" ? turnIdle(rpcSessionId) : turnRunning(rpcSessionId));
  }
  store.dispatch(userLiveSessionChanged(10));
  if (visible) store.dispatch(userCockpitShown());
  store.dispatch(cockpitRailPanelSet("trace"));
  const metadata = makeKanbanMetadata();
  const task = makeTaskSummary({
    kanban: { ...metadata, scheduler: { ...metadata.scheduler!, piSession: link } },
  });
  const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
  const details = vi.fn();
  const start = vi.fn();
  let select: ReturnType<typeof usePiSessionShell>["selectPiSession"] = () => undefined;
  renderWithProviders(
    <PiSessionShellProvider>
      <ContextProbe
        onReady={(callback) => {
          select = callback;
        }}
      />
      <KanbanCardView
        card={card}
        selected={false}
        onShowDetails={details}
        onStartDispatcher={start}
      />
      <PiSessionsSidebarPane />
      <PiSessionHarnessDock />
    </PiSessionShellProvider>,
    { store },
  );
  return { store, details, start, select: (id: string) => select(id) };
}

function expectRecorded(store: ReturnType<typeof createTestStore>) {
  expect(document.querySelector(".pi-session.active")).toHaveTextContent("recorded transcript");
  expect(store.getState().harness.liveCockpitSessionId).toBe(9);
  expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
  expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  expect(document.querySelectorAll(".pi-session")).toHaveLength(2);
  expect(lifecycle).not.toHaveBeenCalled();
}

describe("card dispatcher session navigation", () => {
  it.each([
    ["running", "recorded cockpit:9", true],
    ["idle", "recorded", false],
  ] as const)(
    "selects the real existing %s session from another session/rail",
    (status, link, visible) => {
      const { store, details, start, select } = setup(status, link, visible);
      expect(document.querySelector(".pi-session.active")).toHaveTextContent("manual transcript");
      const dot = screen.getByRole("button", { name: /Open Cockpit Session/ });
      expect(dot).toHaveAttribute("type", "button");
      expect(dot.closest("button button")).toBeNull();
      dot.focus();
      expect(document.activeElement).toBe(dot);
      fireEvent.click(dot);
      expectRecorded(store);
      fireEvent.click(dot);
      expectRecorded(store);
      act(() => {
        select("manual");
        store.dispatch(cockpitRailPanelSet("plan"));
      });
      expect(document.querySelector(".pi-session.active")).toHaveTextContent("manual transcript");
      // Native keyboard activation emits click with detail=0; no custom key handler needed.
      fireEvent.click(dot, { detail: 0 });
      expectRecorded(store);
      expect(details).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Details" }));
      expect(details).toHaveBeenCalledOnce();
    },
  );

  it.each(["unregistered", "disconnected"])(
    "rejects a queued click after %s before React rerenders",
    (reason) => {
      const { store } = setup();
      const dot = screen.getByRole("button", { name: /Open Cockpit Session/ });
      act(() => {
        store.dispatch(
          reason === "unregistered" ? piRpcSessionUnregistered(9) : sessionDisconnected("recorded"),
        );
        fireEvent.click(dot);
      });
      expect(store.getState().harness.liveCockpitSessionId).toBe(10);
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("trace");
      expect(document.querySelector(".pi-session.active")).toHaveTextContent("manual transcript");
      expect(lifecycle).not.toHaveBeenCalled();
    },
  );

  it("preserves visible non-Session rails for ordinary Sidebar selection", () => {
    const { store, select } = setup();
    act(() => select("recorded"));
    expect(document.querySelector(".pi-session.active")).toHaveTextContent("recorded transcript");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("trace");
    expect(lifecycle).not.toHaveBeenCalled();
  });
});
