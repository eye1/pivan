import { act } from "@testing-library/react";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { memorySnapshot, footprintBucket } from "./factories/memorySnapshot";
import type { PiRpcSessionState } from "../features/session-interaction/state/piRpcSlice";
import { Provider } from "react-redux";
import { store } from "../store/store";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import App from "../App";
// Resolve the mocked recovery dependency before the scenario's five-second timer.
// main still starts the real app lifetime inside the assertion boundary below.
import "../app/frontendRecovery";
// Preload the new bootstrap dependency too; main still starts the real adapter.
import "../features/session-interaction/state/piTimingPersistence";

const ports = vi.hoisted(() => ({
  invoke: vi.fn(),
  visible: true,
  roots: [] as Root[],
  disposers: [] as Array<() => void>,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: ports.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
  emit: vi.fn(),
}));
vi.mock("react-dom/client", async (original) => {
  const actual = await original<typeof import("react-dom/client")>();
  return {
    ...actual,
    default: {
      createRoot: (...args: Parameters<typeof createRoot>) => {
        const root = actual.createRoot(...args);
        ports.roots.push(root);
        return root;
      },
    },
  };
});
// Observe app-lifetime disposal, without replacing recovery or collector behavior.
vi.mock("../app/frontendRecovery", async (original) => {
  const actual = await original<typeof import("../app/frontendRecovery")>();
  return {
    ...actual,
    startFrontendRecovery: (...args: Parameters<typeof actual.startFrontendRecovery>) => {
      const dispose = actual.startFrontendRecovery(...args);
      ports.disposers.push(dispose);
      return dispose;
    },
  };
});
vi.mock("../store/thunks/toolBoundaryGuardThunks", () => ({
  applyToolBoundaryGuard: () => async () => {},
}));
vi.mock("../lib/promptTemplateCompatibility", () => ({}));
vi.mock("../App", async () => {
  const { MemoryIndicator } = await import("../features/preferences/ui/MemoryIndicator");
  const { PiSessionShellProvider } = await import("../surfaces/PiSessionPanel");
  return {
    default: () => (
      <PiSessionShellProvider>
        <MemoryIndicator visible={ports.visible} />
      </PiSessionShellProvider>
    ),
  };
});

it("bootstrap treats repeated threshold, invalid and hidden collector responses only as diagnostics", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  let bytes = 0;
  let patch = {};
  let sample = 0;
  ports.invoke.mockImplementation(async (command: string) => {
    if (command === "get_memory_snapshot")
      return memorySnapshot({
        sampleId: `sample-${++sample}`,
        measuredAtMs: Date.now(),
        footprintAgeMs: 0,
        webContentCount: 1,
        webContentFootprint: footprintBucket(1, bytes / 1024),
        ...patch,
      });
    if (command === "frontend_recovery_begin")
      return {
        backendId: "native",
        workspaceRoot: "/fixture",
        lease: { document: 1, workspaceEpoch: 1 },
        checkpoint: null,
      };
    // A retired admission call must be observable even in an original-source control.
    if (command === "frontend_recovery_memory_attempt") return true;
    return [];
  });
  // Load fixture dependencies before entering the fake-clock exercise; cold module
  // transformation must not consume the collector scenario's five-second deadline.
  store.dispatch(
    workspaceSlice.actions.workspaceLoaded({ root: "/fixture", repos: [], epics: [] }),
  );
  const initial = store.getState();
  ports.invoke.mockClear(); // exclude fixture workspace setup, not collector effects
  let sessions: Record<string, PiRpcSessionState> = {};
  const state = vi.spyOn(store, "getState").mockImplementation(() => ({
    ...initial,
    piRpc: { sessions },
  }));
  document.body.innerHTML = '<div id="root"></div>';
  try {
    await act(async () => {
      await import("../main");
    });
    const host = document.getElementById("root");
    const scenarios = ["none", "idle", "running", "tool", "compacting", "question", "unknown"];
    for (const visible of [true, false]) {
      ports.visible = visible;
      // Re-render the existing tree, without restarting the app lifetime/collector.
      await act(async () => {
        ports.roots[0].render(
          <StrictMode>
            <Provider store={store}>
              <App />
            </Provider>
          </StrictMode>,
        );
      });
      for (const scenario of scenarios) {
        sessions =
          scenario === "none"
            ? {}
            : {
                hidden: {
                  sessionId: "hidden",
                  isConnected: true,
                  isRunning: ["running", "tool", "compacting"].includes(scenario),
                  status: scenario === "unknown" ? "connecting" : "idle",
                  activityLog: [],
                  error: null,
                  activeQuestion:
                    scenario === "question" ? { id: "q", method: "input", params: {} } : null,
                  liveResponse: {
                    phase: "waiting",
                    tools: scenario === "tool" ? { t: "executing" } : {},
                    compacting: scenario === "compacting",
                  },
                },
              };
        for (bytes of [
          1_999_999_999, 2_000_000_000, 2_000_000_001, 2_999_999_999, 3_000_000_000, 3_000_000_001,
          4_000_000_000, 4_000_000_000,
        ]) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000);
          });
          expect(document.getElementById("root")).toBe(host);
        }
      }
    }
    for (patch of [
      { measuredAtMs: null },
      { attributionStatus: "unavailable" },
      { measuredAtMs: 1 },
      { webContentCount: 2 },
    ]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
    }
    expect(sample).toBeGreaterThan(100);
    expect(
      ports.invoke.mock.calls.filter(
        ([command]) =>
          ![
            "get_memory_snapshot",
            "frontend_recovery_begin",
            "frontend_recovery_inventory",
            "frontend_recovery_save",
          ].includes(command),
      ),
    ).toEqual([]);
    expect(store.getState().piRpc.sessions).toBe(sessions);
  } finally {
    await act(async () => {
      ports.roots.splice(0).forEach((root) => root.unmount());
    });
    ports.disposers.splice(0).forEach((dispose) => dispose());
    state.mockRestore();
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
