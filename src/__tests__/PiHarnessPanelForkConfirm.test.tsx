import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";
import { createTestStore, makeTaskSummary, makeWorkspaceSummary } from "./factories/index";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import type { TreeEntry } from "../types/piRpc";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

const { mockFork, mockSendRaw, setTree, setSetters } = vi.hoisted(() => {
  let setters: PiRpcEventSetters | undefined;
  return {
    mockFork: vi.fn(async () => "/saved/fork.jsonl"),
    mockSendRaw: vi.fn(),
    setTree: (entries: TreeEntry[]) => setters?.setTreeEntries?.(entries),
    setSetters: (s: PiRpcEventSetters) => {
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
vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: vi.fn(
    (...args: Parameters<typeof import("../hooks/usePiRpcEvents").usePiRpcEvents>) => {
      setSetters(args[3]);
      return vi.fn();
    },
  ),
}));
vi.mock("../features/session-interaction/ui/ActivityFeed", () => ({
  ActivityFeed: vi.fn(() => <div data-testid="activity-feed" />),
}));

const TASK_PATH = "/ws/epics/E0001-x/T0001-job";
const entries: TreeEntry[] = [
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

function setup(savedPath: string | null = null) {
  const rpcId = "s1";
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
    store.dispatch(workspaceLoaded(workspaceWithSavedPath(savedPath)));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: rpcId }));
    store.dispatch(userLiveSessionChanged(7));
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 7, taskPath: TASK_PATH },
    });
  });
  act(() => setTree(entries));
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

describe("fork confirmation", () => {
  it("focuses Cancel and forks once on a double confirmation", async () => {
    setup("/saved/orig.jsonl");
    pickFirstEntry();
    expect(mockFork).not.toHaveBeenCalled();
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

  it("Cancel and Escape dispatch no fork and leave the picker usable", () => {
    const { store } = setup("/saved/orig.jsonl");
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

  it("discards a pending confirmation when the session is unmounted", () => {
    const { view } = setup();
    pickFirstEntry();
    expect(screen.getByRole("alertdialog")).toBeDefined();
    view.unmount();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(mockFork).not.toHaveBeenCalled();
  });
});
