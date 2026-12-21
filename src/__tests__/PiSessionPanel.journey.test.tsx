import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import * as rpc from "../services/piRpc";
import * as closeRequests from "../services/piRpcCloseRequests";
import {
  harnessSlice,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  PiSessionHarnessDock,
  PiSessionShellProvider,
  PiSessionsSidebarPane,
} from "../surfaces/PiSessionPanel";
import { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import { createTestStore } from "./factories/store";
import {
  installResizeObserverMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";

vi.mock("../services/piRpc");
vi.mock("../services/piRpcCloseRequests");
vi.mock("../hooks/usePiRpcEvents");
vi.mock("../services/devBridgeEvents", () => ({ onDevBridgeCommand: async () => () => {} }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));

const path = "/history/pinned.jsonl";
const root = "/ws";
const pinStorage = "pivan.pinned-ai-sessions.%2Fws";
const settings = { model: { provider: "fixture", id: "model" }, thinkingLevel: "high" };

beforeEach(() => {
  vi.mocked(closeRequests.listenPiCloseRequested).mockResolvedValue(() => {});
});
afterEach(() => localStorage.removeItem(pinStorage));

it("pins a sidebar row without selecting it, reopens its exact history, and unpins it without closing", async () => {
  installResizeObserverMock();
  const start = vi.mocked(rpc.piRpcStartSession).mockResolvedValue(7);
  vi.mocked(rpc.piRpcCloseSession).mockResolvedValue(undefined);
  vi.mocked(rpc.piRpcSendRaw).mockResolvedValue(undefined);
  vi.mocked(rpc.piRpcSendInput).mockResolvedValue(undefined);
  vi.mocked(rpc.piRpcResolveSessionPath).mockResolvedValue(path);
  vi.mocked(rpc.piRpcLoadSessionActivity).mockResolvedValue({
    sessionPath: path,
    entries: [],
    savedSettings: settings,
    savedEpicGrouping: { workspaceRoot: root, epicId: null, displayType: "epic" },
  });
  vi.mocked(rpc.piRpcSendRawAndWaitForResponsePayload).mockImplementation(
    async (sessionId, json) => ({
      sessionId,
      command: JSON.parse(json).type,
      success: true,
      data:
        JSON.parse(json).type === "get_available_thinking_levels" ? { levels: ["high"] } : settings,
    }),
  );
  vi.mocked(usePiRpcEvents).mockImplementation((...args) => args[5]?.());

  const store = createTestStore();
  const { dispatch, getState } = store;
  dispatch(
    workspaceSlice.actions.workspaceLoaded(
      makeWorkspaceSummary({
        root,
        epics: [makeEpicSummary({ id: "E0005", slug: "smoke" })],
      }),
    ),
  );
  dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: 21,
      rpcSessionId: "epic",
      label: "Assistant",
      launchIdentity: { role: "epic", epicId: "E0005" },
    }),
  );
  dispatch(piRpcSlice.actions.sessionConnecting("epic"));
  dispatch(piRpcSlice.actions.sessionPathUpdated({ sessionId: "epic", sessionPath: path }));
  dispatch(piRpcSessionRegistered({ cockpitSessionId: 22, rpcSessionId: "other", label: "Plain" }));
  dispatch(userLiveSessionChanged(22));
  renderWithProviders(
    <PiSessionShellProvider>
      <PiSessionsSidebarPane />
    </PiSessionShellProvider>,
    { store },
  );
  const pane = (name: "Open" | "Pinned") => within(screen.getByRole("tabpanel", { name }));
  const show = (name: "Open" | "Pinned") => fireEvent.click(screen.getByRole("tab", { name }));

  const pin = pane("Open").getByRole("button", { name: "Pin Assistant" });
  fireEvent.blur(window);
  pin.focus();
  expect(pin).toHaveFocus();
  fireEvent.keyDown(pin, { key: "Enter" });
  fireEvent.click(pin);
  expect(getState().harness.liveCockpitSessionId).toBe(22);
  expect(pane("Open").getByRole("button", { name: "Unpin Assistant" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  show("Pinned");
  const open = pane("Pinned").getByRole("button", { name: "Assistant", description: "Open" });
  fireEvent.click(open);
  expect(open).toHaveAttribute("aria-current", "true");
  expect(getState().harness.liveCockpitSessionId).toBe(21);
  expect(start).not.toHaveBeenCalled();

  const label = "Renamed assistant";
  act(() =>
    dispatch(harnessSlice.actions.piRpcSessionLabelChanged({ cockpitSessionId: 21, label })),
  );
  show("Open");
  fireEvent.click(pane("Open").getByRole("button", { name: `Close ${label}` }));
  await waitFor(() => expect(rpc.piRpcCloseSession).toHaveBeenCalledExactlyOnceWith("epic"));
  expect(getState().harness.liveCockpitSessionId).toBe(22);
  show("Pinned");
  expect(pane("Pinned").getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
  expect(await pane("Pinned").findByRole("img", { name: "Closed" })).toBeInTheDocument();
  fireEvent.click(
    await pane("Pinned").findByRole("button", { name: label, description: "Closed" }),
  );
  expect(
    await pane("Pinned").findByRole("button", { name: label, description: "Open" }),
  ).toHaveAttribute("aria-current", "true");
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.any(String), undefined, {
    sessionContext: null,
    displayType: "epic",
    sessionPath: path,
  });
  expect(rpc.piRpcLoadSessionActivity).toHaveBeenCalledWith(path);
  expect(rpc.piRpcSendInput).not.toHaveBeenCalled();
  fireEvent.click(pane("Pinned").getByRole("button", { name: `Unpin ${label}` }));
  expect(pane("Pinned").getByText("No pinned sessions")).toBeVisible();
  show("Open");
  expect(pane("Open").getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
  expect(
    pane("Open").getByRole("tab", { name: new RegExp(label), selected: true }),
  ).toHaveAccessibleDescription("Epic assistant");
  expect(pane("Open").getAllByRole("tab")).toHaveLength(2);
});

it("keeps drafts, queued input and questions open, then removes only the confirmed helper", async () => {
  installResizeObserverMock();
  const listen = vi.mocked(closeRequests.listenPiCloseRequested).mockClear();
  const reply = vi.mocked(closeRequests.piRpcReplyToCloseRequest).mockClear();
  const sentChecks: boolean[] = [];
  reply.mockImplementation(async (_request, hasInput) => {
    const blocked = hasInput();
    sentChecks.push(blocked);
    return !blocked;
  });
  const store = createTestStore();
  const { dispatch, getState } = store;
  dispatch(workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root, epics: [] })));
  for (const [sessionId, cockpitSessionId] of [
    ["helper", 31],
    ["coordinator", 32],
  ] as const) {
    dispatch(
      piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sessionId, label: sessionId }),
    );
    dispatch(piRpcSlice.actions.sessionConnecting(sessionId));
    dispatch(piRpcSlice.actions.sessionConnected(sessionId));
  }
  dispatch(userLiveSessionChanged(31));
  renderWithProviders(
    <PiSessionShellProvider>
      <PiSessionsSidebarPane />
      <PiSessionHarnessDock />
    </PiSessionShellProvider>,
    { store },
  );
  const receive = listen.mock.calls.at(-1)?.[0];
  if (!receive) throw new Error("Close listener was not installed");
  const check = async (count: number, blocks: boolean) => {
    act(() => receive({ sessionId: "helper", requestId: String(count) }));
    await waitFor(() => expect(sentChecks).toHaveLength(count));
    expect(sentChecks.at(-1)).toBe(blocks);
    if (blocks) expect(screen.getByRole("tab", { name: /helper/ })).toBeVisible();
  };
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "Unsent draft" } });
  await check(1, true);
  expect(input).toHaveValue("Unsent draft");
  fireEvent.change(input, { target: { value: "" } });
  act(() =>
    dispatch(
      piRpcSlice.actions.questionReceived({ sessionId: "helper", id: "q", method: "confirm" }),
    ),
  );
  await check(2, true);
  act(() => {
    dispatch(piRpcSlice.actions.questionAnswered({ sessionId: "helper", id: "q" }));
    dispatch(
      piRpcSlice.actions.queuedInputRequested({
        sessionId: "helper",
        text: "Waiting",
        mode: "followUp",
        requestId: "queue",
      }),
    );
    dispatch(userLiveSessionChanged(32));
  });
  await check(3, true);
  act(() => {
    dispatch(piRpcSlice.actions.sessionDisconnected("helper"));
    dispatch(piRpcSlice.actions.sessionConnecting("helper"));
    dispatch(piRpcSlice.actions.sessionConnected("helper"));
  });
  await check(4, false);
  await waitFor(() =>
    expect(screen.queryByRole("tab", { name: /helper/ })).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("tab", { name: /coordinator/, selected: true })).toBeVisible();
  expect(getState().harness.liveCockpitSessionId).toBe(32);
});
