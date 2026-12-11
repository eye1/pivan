import { act, cleanup, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import {
  usePiSessionShell,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import { useOpenSessionRestore } from "../features/session-launch/hooks/useOpenSessionRestore";
import { restoreOpenSessionsSet } from "../store/slices/uiPrefsSlice";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanTask, makePivanWorkspaceWithTasks } from "./factories/index";
import { piRpcUpdateSessionShellContext } from "../services/piRpc";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { RememberedSession } from "../features/session-launch/domain/sessionRestore";

const io = vi.hoisted(() => ({
  start: vi.fn(),
  history: vi.fn(),
  input: vi.fn(),
  resolve: vi.fn(),
  nativeId: vi.fn(),
}));

vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcStartSession: (...args: unknown[]) => io.start(...args),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcLoadSessionActivity: (...args: unknown[]) => io.history(...args),
  piRpcResolveSessionPath: (...args: unknown[]) => io.resolve(...args),
  piRpcSendInput: (...args: unknown[]) => io.input(...args),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async (sessionId: string, json: string) => ({
    sessionId,
    command: JSON.parse(json).type,
    success: true,
    data:
      JSON.parse(json).type === "get_available_thinking_levels"
        ? { levels: ["off"] }
        : { model: { provider: "fixture", id: "saved" }, thinkingLevel: "off" },
  })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
}));
vi.mock("../services/frontendRecovery", async (original) => ({
  ...(await original<typeof import("../services/frontendRecovery")>()),
  readNativeProcessId: () => io.nativeId(),
}));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  scanCurrentWorkspace: vi.fn(async () => workspace),
  readWorkspaceFile: vi.fn(async () => "Fixture artifact"),
}));
vi.mock("../services/piRpcRefresh", () => ({ refreshPiRpcSessionSnapshot: vi.fn() }));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
  reportDevBridgeResult: vi.fn(async () => undefined),
}));
vi.mock("../features/session-launch/ui/PiSessionShellPresentation", () => ({
  PiSessionHarnessStack: ({
    tabs,
    onResponseListenerReady,
  }: {
    tabs: { sessionId: string }[];
    onResponseListenerReady: (sessionId: string) => void;
  }) => {
    for (const tab of tabs) onResponseListenerReady(tab.sessionId);
    return null;
  },
  PiSessionHarnessDock: () => null,
  PiSessionsSidebarPane: () => null,
}));

const ROOT = "/ws";
const task = makePivanTask({ id: "T2044", slug: "analytics-pilot" });
const workspace = { ...makePivanWorkspaceWithTasks([task]), root: ROOT };
const STORAGE_KEY = `pivan.open-ai-sessions.${encodeURIComponent(ROOT)}`;

const entry = (name: string, overrides: Partial<RememberedSession> = {}): RememberedSession => ({
  sessionId: `old-${name}`,
  path: `/h/${name}.jsonl`,
  kind: "ordinary",
  label: `Session ${name}`,
  status: "idle",
  ...overrides,
});

function seed(entries: RememberedSession[], backendId = "native-old") {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: 1, workspaceRoot: ROOT, backendId, entries }),
  );
}

function Harness({
  restoreTask,
  onShell,
}: {
  restoreTask: Parameters<typeof useOpenSessionRestore>[0]["restoreTask"];
  onShell: (shell: PiSessionShellContextValue) => void;
}) {
  onShell(usePiSessionShell());
  useOpenSessionRestore({ restoreTask });
  return null;
}

function mount(restoreTask = vi.fn(async () => null as string | null)) {
  const store = createTestStore();
  store.dispatch(summaryRefreshed(workspace));
  let shell: PiSessionShellContextValue | undefined;
  const view = render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <Harness restoreTask={restoreTask} onShell={(value) => (shell = value)} />
      </PiSessionShellProvider>
    </Provider>,
  );
  return { store, view, restoreTask, shell: () => shell! };
}

const sessionHistory = (entries: PiRpcActivityEntry[] = []) => ({ sessionPath: "", entries });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  let cockpit = 100;
  io.start.mockImplementation(async () => ++cockpit);
  io.history.mockImplementation(async () =>
    sessionHistory([{ type: "user-input", text: "go", ts: 1 }]),
  );
  io.resolve.mockImplementation(async (path: string) => path);
  io.input.mockResolvedValue(undefined);
  io.nativeId.mockResolvedValue("native-new");
});
afterEach(() => cleanup());

describe("restoring open AI sessions after a cold start", () => {
  it("reopens every remembered session in the background and continues only running ones", async () => {
    seed([
      entry("idle"),
      entry("running", { status: "running" }),
      entry("task", {
        kind: "task",
        status: "running",
        taskPath: "/ws/epics/E1/T1-x",
        runId: "run-1",
      }),
      entry("task-idle", {
        kind: "task",
        taskPath: "/ws/epics/E1/T2-y",
        runId: "run-2",
      }),
    ]);
    const app = mount();

    await waitFor(() => expect(app.shell().tabs).toHaveLength(2));
    await waitFor(() => expect(io.input).toHaveBeenCalledTimes(1));
    expect(io.input).toHaveBeenCalledWith(
      expect.stringMatching(/^pi-session-/),
      "Continue from where you left off.",
    );
    expect(io.start).toHaveBeenCalledTimes(2);
    expect(app.restoreTask).toHaveBeenCalledTimes(2);
    expect(app.restoreTask).toHaveBeenCalledWith(
      { taskPath: "/ws/epics/E1/T1-x", runId: "run-1" },
      true,
    );
    expect(app.restoreTask).toHaveBeenCalledWith(
      { taskPath: "/ws/epics/E1/T2-y", runId: "run-2" },
      false,
    );
    expect(app.store.getState().harness.pendingPiRpcSessionId).toBeNull();
    expect(app.store.getState().harness.liveCockpitSessionId).toBeNull();
  });

  it.each(["epic", "ordinary"] as const)(
    "restores %s history without saved identity and only associates the ordinary session",
    async (kind) => {
      const restored = entry("analytics", { kind, label: "Code analytics" });
      const prompt =
        kind === "epic"
          ? "You are a long-lived Pivan epic assistant focused on E0007 — repohub-gui."
          : "Review analytics work.";
      const entries: PiRpcActivityEntry[] = [
        { type: "user-input", text: prompt, ts: 1 },
        { type: "text", delta: `The pilot is ${task.path}.`, ts: 2 },
      ];
      io.history.mockResolvedValue({ sessionPath: restored.path, entries });
      seed([restored]);
      const app = mount();
      await waitFor(() => {
        expect(app.shell().tabs).toHaveLength(1);
        const session = app.store.getState().piRpc.sessions[app.shell().tabs[0].sessionId];
        expect(session?.isRestoringSession).toBe(false);
        expect(session?.activityLog).toEqual(
          expect.arrayContaining([expect.objectContaining(entries[1])]),
        );
      });
      expect(app.store.getState().sessions.byId[101]?.taskPath ?? null).toBe(
        kind === "ordinary" ? task.path : null,
      );
      if (kind === "epic") expect(piRpcUpdateSessionShellContext).not.toHaveBeenCalled();
      else
        expect(piRpcUpdateSessionShellContext).toHaveBeenCalledWith(
          app.shell().tabs[0].sessionId,
          expect.objectContaining({ taskPath: task.path }),
        );
      expect(io.input).not.toHaveBeenCalled();
    },
  );

  it("does not continue a running session whose history awaits operator input", async () => {
    io.history.mockResolvedValue(
      sessionHistory([{ type: "text", delta: "Which option do you prefer?", ts: 1 }]),
    );
    seed([entry("waiting", { status: "running" })]);
    const app = mount();

    await waitFor(() => expect(app.shell().tabs).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(io.input).not.toHaveBeenCalled();
  });

  it("skips missing histories, already-open ones and task refusals with a visible notice", async () => {
    io.resolve.mockImplementation(async (path: string) => (path.includes("gone") ? null : path));
    seed([
      entry("gone"),
      entry("kept"),
      entry("task", { kind: "task", taskPath: "/ws/epics/E1/T1-x", runId: "run-1" }),
    ]);
    const restoreTask = vi.fn(async () => "Task is finalized, cancelled, or already live");
    const app = mount(restoreTask);

    await waitFor(() => expect(app.shell().tabs).toHaveLength(1));
    await waitFor(() =>
      expect(app.store.getState().uiPrefs.notifications.map((n) => n.message)).toEqual([
        expect.stringContaining("Restored 1 AI session. Skipped 2"),
      ]),
    );
    const message = app.store.getState().uiPrefs.notifications[0].message;
    expect(message).toContain("Session gone (session file not found)");
    expect(message).toContain("Task is finalized");
  });

  it("leaves a frontend-only reset alone because the native process is unchanged", async () => {
    seed([entry("a", { status: "running" })], "native-new");
    const app = mount();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(app.shell().tabs).toHaveLength(0);
    expect(io.start).not.toHaveBeenCalled();
    expect(io.input).not.toHaveBeenCalled();
    expect(app.restoreTask).not.toHaveBeenCalled();
  });

  it("restores nothing and forgets the record when the setting is off", async () => {
    localStorage.setItem("pivan.restore-open-sessions", "false");
    seed([entry("a", { status: "running" })]);
    const app = mount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(app.store.getState().uiPrefs.restoreOpenSessions).toBe(false);
    expect(app.shell().tabs).toHaveLength(0);
    expect(io.start).not.toHaveBeenCalled();
    expect(io.input).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("restores nothing when the setting is switched on after launch", async () => {
    localStorage.setItem("pivan.restore-open-sessions", "false");
    seed([entry("a")]);
    const app = mount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    act(() => {
      app.store.dispatch(restoreOpenSessionsSet(true));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(io.start).not.toHaveBeenCalled();
    expect(app.shell().tabs).toHaveLength(0);
  });

  it("fails closed on an unsupported record", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 9, entries: [] }));
    const app = mount();
    await waitFor(() =>
      expect(app.store.getState().uiPrefs.notifications[0]?.message).toContain(
        "incompatible version",
      ),
    );
    expect(io.start).not.toHaveBeenCalled();
  });

  it("keeps remembering sessions, claims the record for this process and drops closed tabs", async () => {
    seed([entry("a")]);
    const app = mount();
    await waitFor(() => expect(app.shell().tabs).toHaveLength(1));
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(stored.backendId).toBe("native-new");
      expect(stored.entries.map((e: RememberedSession) => e.path)).toEqual(["/h/a.jsonl"]);
    });
    await act(async () => {
      await app.shell().closePiSession(app.shell().tabs[0].sessionId);
    });
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).entries).toEqual([]);
    });
  });

  it("restores at most once per native process", async () => {
    seed([entry("a")]);
    const first = mount();
    await waitFor(() => expect(first.shell().tabs).toHaveLength(1));
    first.view.unmount();
    expect(io.start).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(stored.backendId).toBe("native-new");
    const second = mount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(second.shell().tabs).toHaveLength(0);
    expect(io.start).toHaveBeenCalledTimes(1);
  });
});
