/**
 * Fork confirmation for task-related Pi sessions: warns before any fork-side mutation,
 * stays silent for ordinary sessions, and cancellation is a no-op.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";
import { createTestStore, makeTaskSummary, makeWorkspaceSummary } from "./factories/index";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskCreationDeliveryRecorded } from "../store/slices/sessionsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

const { mockFork, mockSendRaw, setTree } = vi.hoisted(() => {
  let setters: { setTreeEntries?: (entries: unknown[]) => void } | null = null;
  return {
    mockFork: vi.fn(async () => "/saved/fork.jsonl"),
    mockSendRaw: vi.fn(),
    setTree: (entries: unknown[]) => setters?.setTreeEntries?.(entries),
    setSetters: (s: typeof setters) => {
      setters = s;
    },
  };
});

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({ levels: ["off"] })),
  piRpcSendInput: vi.fn(),
  piRpcSendAnswer: vi.fn(),
  piRpcSendAbort: vi.fn(),
  piRpcSendRaw: (...args: unknown[]) => mockSendRaw(...args),
  piRpcSendRawAndWaitForResponse: vi.fn(),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => ({ success: true, data: {} })),
  piRpcLoadSessionActivity: vi.fn(),
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcHydrateActivityEntry: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceFile: vi.fn(),
  openOutsidePreviewInDefaultApp: vi.fn(async () => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(vi.fn())),
  emit: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../store/thunks/piResumeSessionThunks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../store/thunks/piResumeSessionThunks")>()),
  forkAndPublishSessionHistory: mockFork,
}));
vi.mock("../hooks/usePiRpcEvents", async () => {
  const hoisted = await import("vitest");
  void hoisted;
  return {
    usePiRpcEvents: vi.fn((...args: unknown[]) => {
      (globalThis as { __forkSetters?: unknown }).__forkSetters = args[4];
      return vi.fn();
    }),
  };
});
vi.mock("../features/session-interaction/ui/ActivityFeed", () => ({
  ActivityFeed: vi.fn(() => <div data-testid="activity-feed" />),
}));

const TASK_PATH = "/ws/epics/E0001-x/T0001-job";
const entries = [
  { id: "m1", parentId: null, type: "message", role: "user", text: "first", isCurrent: false },
  { id: "m2", parentId: "m1", type: "message", role: "assistant", text: "reply", isCurrent: true },
];

function workspaceWithSavedPath(piSessionPath: string | null) {
  return makeWorkspaceSummary({
    root: "/ws",
    epics: [
      {
        id: "E0001",
        slug: "x",
        path: "/ws/epics/E0001-x",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T0001",
            slug: "job",
            path: TASK_PATH,
            kanban: piSessionPath ? ({ scheduler: { piSessionPath } } as never) : null,
          }),
        ],
      },
    ],
  });
}

function setup(opts: {
  rpcId?: string;
  taskPath?: string | null;
  savedPath?: string | null;
  creator?: boolean;
  channel?: boolean;
}) {
  const rpcId = opts.rpcId ?? "s1";
  const store = createTestStore({
    piRpc: {
      sessions: {
        [rpcId]: {
          sessionId: rpcId,
          isConnected: true,
          isRunning: false,
          status: "idle",
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
  const view = renderWithProviders(
    <PiHarnessPanel sessionId={rpcId} cockpitSessionId={7} isActive />,
    { store },
  );
  act(() => {
    store.dispatch(workspaceLoaded(workspaceWithSavedPath(opts.savedPath ?? null)));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 7,
        rpcSessionId: rpcId,
        ...(opts.creator ? { launchIdentity: { role: "creator" as const } } : {}),
      }),
    );
    store.dispatch(userLiveSessionChanged(7));
    if (opts.taskPath)
      store.dispatch({
        type: "sessions/taskRemembered",
        payload: { sessionId: 7, taskPath: opts.taskPath },
      });
    if (opts.channel)
      store.dispatch(
        taskCreationDeliveryRecorded({
          rpcSessionId: rpcId,
          delivery: { capable: true, status: "ready" },
        }),
      );
  });
  act(() => {
    (
      (globalThis as { __forkSetters?: { setTreeEntries: (e: unknown[]) => void } })
        .__forkSetters as { setTreeEntries: (e: unknown[]) => void }
    ).setTreeEntries(entries);
  });
  return { store, view };
}

function dialogButton(name: string) {
  return within(screen.getByRole("alertdialog")).getByRole("button", { name });
}

function pickFirstEntry() {
  fireEvent.click(screen.getByRole("option", { name: /first/ }));
}

beforeEach(() => {
  installResizeObserverMock();
  mockFork.mockClear();
  mockSendRaw.mockClear();
});
afterEach(() => vi.restoreAllMocks());
void setTree;

describe("fork confirmation", () => {
  it("warns an implementation session with saved linkage and forks once on confirm", async () => {
    setup({ taskPath: TASK_PATH, savedPath: "/saved/orig.jsonl" });
    pickFirstEntry();
    expect(mockFork).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: "Fork this task conversation?" });
    expect(dialog.textContent).toContain("Resume task will reopen the original—not this fork");
    expect(dialogButton("Cancel")).toHaveFocus();
    const confirm = dialogButton("Fork anyway");
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(mockFork).toHaveBeenCalledTimes(1);
    expect(mockFork).toHaveBeenCalledWith(expect.objectContaining({ entryId: "m1" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("omits the Resume claim when the task has no saved conversation link", () => {
    setup({ taskPath: TASK_PATH, savedPath: null });
    pickFirstEntry();
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Files already changed will remain changed.");
    expect(dialog.textContent).not.toContain("Resume");
  });

  it.each([
    ["before publication", { creator: true }],
    [
      "after association",
      { creator: true, taskPath: TASK_PATH, savedPath: "/s.jsonl", channel: true },
    ],
    ["by publication channel alone", { channel: true }],
  ])("uses guided Create wording %s", (_name, opts) => {
    setup(opts);
    pickFirstEntry();
    const dialog = screen.getByRole("alertdialog", {
      name: "Fork this task-creation conversation?",
    });
    expect(dialog.textContent).toContain("Automatic task-publication linking");
    expect(dialog.textContent).not.toContain("Resume task");
  });

  it("Cancel and Escape dispatch no fork and leave the picker usable", () => {
    const { store } = setup({ taskPath: TASK_PATH, savedPath: "/saved/orig.jsonl" });
    const before = store.getState().sessions.byId[7]?.taskPath;
    pickFirstEntry();
    fireEvent.click(dialogButton("Cancel"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(mockFork).not.toHaveBeenCalled();
    expect(mockSendRaw.mock.calls.map(([, json]) => JSON.parse(json).type)).not.toContain(
      "session_branch",
    );
    expect(store.getState().sessions.byId[7]?.taskPath).toBe(before);
    pickFirstEntry();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(mockFork).not.toHaveBeenCalled();
  });

  it("does not warn an ordinary session, even when a label looks task-like", async () => {
    setup({});
    pickFirstEntry();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => undefined);
    expect(mockFork).toHaveBeenCalledTimes(1);
  });

  it("discards a pending confirmation when the session is unmounted", () => {
    const { view } = setup({ taskPath: TASK_PATH });
    pickFirstEntry();
    expect(screen.getByRole("alertdialog")).toBeDefined();
    view.unmount();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(mockFork).not.toHaveBeenCalled();
  });
});
