import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { PiSessionShellProvider, PiSessionHarnessDock } from "../surfaces/PiSessionPanel";
import { startFrontendRecovery, reportRecoverySurface } from "../app/frontendRecovery";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { getPiRpcListenerCounts } from "../services/piRpcEvents";
import type { RecoveryAttachment, RecoveryBootstrap } from "../services/frontendRecovery";

const { invoke, listeners } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    const handlers = listeners.get(name) ?? new Set();
    handlers.add(callback);
    listeners.set(name, handlers);
    return () => {
      handlers.delete(callback);
      if (!handlers.size) listeners.delete(name);
    };
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const model = { provider: "fixture", id: "worker", contextWindow: 200000 };
const runtime = {
  sessionFile: "/history/original.jsonl",
  sessionName: "Original worker",
  isStreaming: true,
  isCompacting: false,
  pendingMessageCount: 0,
  model,
  thinkingLevel: "high",
};
const bootstrap: RecoveryBootstrap = {
  backendId: "native-one",
  workspaceRoot: "/fixture",
  lease: { document: 2, workspaceEpoch: 1 },
  checkpoint: {
    schemaVersion: 1,
    epicId: null,
    taskPath: null,
    sessionId: "survivor",
    surface: "cockpit",
    recents: [],
  },
};
const attachment: RecoveryAttachment = {
  sequence: 20,
  runtime,
  history: {
    sessionPath: runtime.sessionFile,
    entries: [{ type: "text", delta: "Original history", ts: 1 }],
  },
  partial: null,
  tools: [],
  compacting: false,
  running: true,
  question: { id: "same-question", method: "confirm", message: "Original question" },
};
let stop: (() => void) | undefined;
function emit(name: string, payload: unknown) {
  listeners.get(`pi-rpc:${name}`)?.forEach((callback) => callback({ payload }));
}

beforeEach(() => {
  installResizeObserverMock();
  invoke.mockReset();
  reportRecoverySurface("kanban");
  invoke.mockImplementation(async (command, args) => {
    if (command === "frontend_recovery_begin") return bootstrap;
    if (command === "frontend_recovery_inventory")
      return [{ sessionId: "survivor", cockpitSessionId: 24, context: null }];
    if (command === "frontend_recovery_attach") return attachment;
    if (command === "pi_rpc_task_created_snapshot")
      return {
        capable: false,
        origin: null,
        acknowledgedSequence: 0,
        receipts: [],
        diagnostics: [],
      };
    if (command === "pi_rpc_get_settings_snapshot")
      return { settings: { thinkingLevels: ["off", "high"] } };
    if (command === "pi_rpc_send_raw") {
      const request = JSON.parse(String(args?.json));
      const data =
        request.type === "get_state"
          ? runtime
          : request.type === "get_available_thinking_levels"
            ? { levels: ["off", "high"] }
            : request.type === "get_commands"
              ? { commands: [] }
              : { cost: 0, tokens: { input: 0, output: 0 } };
      queueMicrotask(() =>
        emit("response", {
          sessionId: "survivor",
          command: request.type,
          responseId: request.id,
          success: true,
          data,
        }),
      );
    }
    return undefined;
  });
});
afterEach(async () => {
  cleanup();
  stop?.();
  stop = undefined;
  await Promise.resolve();
  expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
});

function mountDocument() {
  const store = createTestStore();
  stop = startFrontendRecovery(store);
  const mounted = render(
    <Provider store={store}>
      <PiSessionShellProvider>
        <PiSessionHarnessDock />
      </PiSessionShellProvider>
    </Provider>,
  );
  act(() => {
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/fixture", epics: [], repos: [] }),
    );
  });
  return { store, mounted };
}

function assertReadOnlyAttachment() {
  const unexpected = invoke.mock.calls.filter(
    ([command]) =>
      !command.startsWith("frontend_recovery_") &&
      ![
        "pi_rpc_send_raw",
        "pi_rpc_get_settings_snapshot",
        "pi_rpc_task_created_snapshot",
        "append_state_log_line",
      ].includes(command),
  );
  expect(unexpected).toEqual([]);
  for (const [command, args] of invoke.mock.calls) {
    if (command === "pi_rpc_send_raw") expect(JSON.parse(String(args?.json)).type).toMatch(/^get_/);
  }
}

describe("fresh document with the real provider and session event workflow", () => {
  it("keeps a cold native start blank in the real provider", async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation((command, args) =>
      command === "frontend_recovery_begin"
        ? Promise.resolve({ ...bootstrap, checkpoint: null })
        : command === "frontend_recovery_inventory"
          ? Promise.resolve([])
          : original(command, args),
    );
    const { store } = mountDocument();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("frontend_recovery_inventory", {
        lease: bootstrap.lease,
      }),
    );
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().tabs.activeTabId).toBeNull();
    expect(store.getState().recents.entries).toEqual([]);
    expect(screen.queryByText("Original history")).toBeNull();
    assertReadOnlyAttachment();
  });

  it("answers the original pending question only after an explicit current-document gesture", async () => {
    mountDocument();
    const yes = await screen.findByRole("button", { name: "Yes" });
    assertReadOnlyAttachment();
    expect(invoke.mock.calls.some(([command]) => command === "pi_rpc_send_answer")).toBe(false);
    fireEvent.click(yes);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("pi_rpc_send_answer", {
        sessionId: "survivor",
        questionId: "same-question",
        value: "true",
      }),
    );
    expect(invoke.mock.calls.filter(([command]) => command === "pi_rpc_send_answer")).toHaveLength(
      1,
    );
  });

  it("restores original identity/question and then routes genuinely new events without launching or configuring", async () => {
    const { store } = mountDocument();
    await waitFor(() =>
      expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    expect(store.getState().harness.piRpcSessionIdByCockpitId[24]).toBe("survivor");
    expect(store.getState().piRpc.sessions.survivor.activeQuestion?.id).toBe("same-question");
    expect(await screen.findByText(/Pi asks: Original question/)).toBeVisible();
    expect(screen.getByText("Original history")).toBeVisible();
    assertReadOnlyAttachment();
    act(() =>
      emit("text", { sessionId: "survivor", delta: " New live output", recoverySequence: 21 }),
    );
    await waitFor(() =>
      expect(
        store
          .getState()
          .piRpc.sessions.survivor.activityLog.some(
            (item) => item.type === "text" && item.delta.includes("New live output"),
          ),
      ).toBe(true),
    );
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 22, handlerRegistrations: 22 });
    assertReadOnlyAttachment();
  });

  it("reattaches a second fresh store without duplicate histories, extra listeners, or replacement execution", async () => {
    const first = mountDocument();
    await waitFor(() =>
      expect(first.store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    first.mounted.unmount();
    stop?.();
    await Promise.resolve();
    const second = mountDocument();
    await waitFor(() =>
      expect(second.store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    expect(
      second.store
        .getState()
        .piRpc.sessions.survivor.activityLog.filter(
          (item) => item.type === "text" && item.delta === "Original history",
        ),
    ).toHaveLength(1);
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 22, handlerRegistrations: 22 });
    assertReadOnlyAttachment();
  });
});
