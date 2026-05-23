import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFileWatcherListener } from "../store/fileWatcherListener";
import { gitSyncPathMarked } from "../store/slices/gitSlice";

const { handlers, unlisten } = vi.hoisted(() => ({
  handlers: {} as Record<
    string,
    ((event: { payload: { path: string; kind: string } }) => void) | undefined
  >,
  unlisten: vi.fn(),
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

function state() {
  return {
    tabs: { byId: {} },
    workspace: { summary: { root: "/ws", epics: [], repos: [] }, expandedPaths: [] },
    harness: { liveCockpitSessionId: null, piRpcSessionIds: [] },
    sessions: { byId: {} },
    git: { selectedDiffPath: null },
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
