import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFileWatcherListener } from "../store/fileWatcherListener";
import { gitSyncPathMarked } from "../store/slices/gitSlice";

const { handlers, unlisten, mockLoadAllGitStatus, mockLoadDiff } = vi.hoisted(() => ({
  handlers: {} as Record<
    string,
    ((event: { payload: { path: string; kind: string } }) => void) | undefined
  >,
  unlisten: vi.fn(),
  mockLoadAllGitStatus: vi.fn((payload) => ({ type: "git/loadAllStatus", payload })),
  mockLoadDiff: vi.fn((payload) => ({ type: "git/loadDiff", payload })),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (eventName: string, cb: (event: { payload: { path: string; kind: string } }) => void) => {
      handlers[eventName] = cb;
      return unlisten;
    },
  ),
}));

vi.mock("../store/recentlySaved", () => ({
  wasRecentlySaved: () => false,
}));

vi.mock("../store/thunks/gitThunks", () => ({
  loadAllGitStatus: (payload: unknown) => mockLoadAllGitStatus(payload),
  loadDiff: (payload: unknown) => mockLoadDiff(payload),
}));

function state(overrides: Record<string, unknown> = {}) {
  return {
    tabs: { byId: {} },
    workspace: { summary: { root: "/ws", epics: [], repos: [] }, expandedPaths: [] },
    harness: { liveCockpitSessionId: null, piRpcSessionIds: [] },
    sessions: { byId: {} },
    git: { selectedDiffPath: null },
    ...overrides,
  } as never;
}

describe("fileWatcherListener pending git sync tracking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.keys(handlers).forEach((key) => delete handlers[key]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks watcher-observed workspace files as pending native git sync paths", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(dispatch).toHaveBeenCalledWith(gitSyncPathMarked("/ws/README.md"));
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === gitSyncPathMarked.type),
    ).toHaveLength(1);
    stop();
  });

  it("debounces git metadata events for 1000ms and refreshes status plus selected diff", async () => {
    const dispatch = vi.fn();
    const getState = () =>
      state({
        tabs: { byId: { diff: { id: "diff", kind: "git-diff", path: "/ws/README.md" } } },
        git: { selectedDiffPath: "/ws/README.md" },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["git-metadata-changed"]?.({ payload: { path: "/ws/.git/index", kind: "modified" } });
    handlers["git-metadata-changed"]?.({
      payload: { path: "/ws/repos/foo/.git/refs/heads/main", kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(mockLoadAllGitStatus).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(mockLoadAllGitStatus).toHaveBeenCalledTimes(1);
    expect(mockLoadAllGitStatus).toHaveBeenCalledWith({ background: true });
    expect(mockLoadDiff).toHaveBeenCalledWith({
      path: "/ws/README.md",
      openTabs: expect.any(Array),
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/loadAllStatus",
      payload: { background: true },
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/loadDiff",
      payload: { path: "/ws/README.md", openTabs: expect.any(Array) },
    });
    stop();
  });

  it("does not mark repos paths as pending native git sync paths", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({
      payload: { path: "/ws/repos/km-payment/src/index.ts", kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(60);

    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathMarked.type)).toBe(
      false,
    );
    stop();
  });
});
