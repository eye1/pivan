import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { makeProjectFileTab } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { openFile } from "../features/editor/commands";
import { userOpenLogPreview, publishLogSnapshot } from "../features/editor/state/logPreviewThunks";
import { fileOpened } from "../features/editor/state/recentsSlice";
import {
  logAutoRefreshChanged,
  userTabActivated,
  userTabClosed,
  tabOpened,
  userOpenEditor,
} from "../features/editor/state/tabsSlice";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import type { LogTailSnapshot } from "../shared/logTail";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const path = "/ws/build.LOG";
const snapshot = (overrides: Partial<LogTailSnapshot> = {}): LogTailSnapshot => ({
  state: "ready",
  path,
  text: "build output",
  message: null,
  size: 12,
  start: 0,
  version: "1",
  omittedPrefix: false,
  ...overrides,
});
function store() {
  const result = createTestStore();
  result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return result;
}
beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue(snapshot());
});

describe("explicit log visits in Recent files", () => {
  it("records canonical identity, moves reuse ahead of documents once and preserves tab/recall", async () => {
    const result = store();
    await result.dispatch(openFile({ path: "/ws/alias.LOG", source: "project" }));
    const log = selectActiveTab(result.getState())!;
    expect(log).toMatchObject({ kind: "log-preview", path, autoRefresh: true, isReadOnly: true });
    expect(result.getState().recents.entries).toEqual([
      { path, source: "project", position: null },
    ]);
    result.dispatch(logAutoRefreshChanged({ tabId: log.id, enabled: false }));
    const retainedLog = result.getState().tabs.byId[log.id];
    const doc = makeProjectFileTab({ id: "doc", path: "/ws/readme.md" });
    result.dispatch(tabOpened(doc));
    result.dispatch(fileOpened({ path: doc.path, source: "project" }));
    await result.dispatch(openFile({ path, source: "project" }));
    await result.dispatch(openFile({ path, source: "project" }));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(selectActiveTab(result.getState())).toBe(retainedLog);
    expect(result.getState().recents.entries.map((entry) => entry.path)).toEqual([path, doc.path]);
    expect(result.getState().tabs.documentViewHistory).toEqual([log.id, doc.id]);
    result.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    result.dispatch(userOpenEditor());
    expect(selectActiveTab(result.getState())).toBe(retainedLog);
    expect(invoke).toHaveBeenCalledTimes(1);
    result.dispatch(userTabClosed(log.id));
    await result.dispatch(openFile({ path, source: "project" }));
    expect(selectActiveTab(result.getState())).toMatchObject({
      kind: "log-preview",
      autoRefresh: true,
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("shares the existing mixed-file cap and never changes MRU on passive snapshot publication", async () => {
    const result = store();
    for (let i = 0; i < 20; i++)
      result.dispatch(
        fileOpened({ path: `/ws/${i}.md`, source: i % 2 ? "project" : "task-artifact" }),
      );
    await result.dispatch(openFile({ path, source: "project" }));
    expect(result.getState().recents.entries).toHaveLength(20);
    expect(result.getState().recents.entries[19]?.path).toBe("/ws/1.md");
    result.dispatch(fileOpened({ path: "/ws/next.md", source: "project" }));
    const before = result.getState().recents;
    const history = result.getState().tabs.documentViewHistory;
    const tab = selectActiveTab(result.getState());
    if (tab?.kind !== "log-preview") throw new Error("Expected log preview");
    result.dispatch(logAutoRefreshChanged({ tabId: tab.id, enabled: true }));
    result.dispatch(
      publishLogSnapshot(
        {
          tabId: tab.id,
          lifetime: tab.lifetime,
          workspace: "/ws",
          request: 0,
          automatic: true,
          snapshot: snapshot({ text: "updated" }),
        },
        result.getState().workspace.summary,
      ),
    );
    expect(selectActiveTab(result.getState())).toMatchObject({ snapshot: { text: "updated" } });
    expect(result.getState().recents).toBe(before);
    expect(result.getState().tabs.documentViewHistory).toBe(history);
  });

  it.each(["missing", "rejected", "nontext", "unavailable"] as const)(
    "does not enroll or reorder a %s preview, including explicit reuse",
    async (state) => {
      const result = store();
      result.dispatch(fileOpened({ path, source: "project" }));
      result.dispatch(fileOpened({ path: "/ws/other.md", source: "project" }));
      const before = result.getState().recents;
      invoke.mockImplementation(async (command: string) =>
        command === "open_outside_preview_in_default_app"
          ? false
          : snapshot({ state, text: "", message: state }),
      );
      await result.dispatch(openFile({ path, source: "project" }));
      expect(selectActiveTab(result.getState())).toMatchObject({
        kind: "log-preview",
        snapshot: { state },
      });
      await result.dispatch(openFile({ path, source: "project" }));
      expect(result.getState().recents).toBe(before);
      const retained = selectActiveTab(result.getState());
      result.dispatch(userTabActivated(null));
      result.dispatch(userOpenEditor());
      expect(selectActiveTab(result.getState())).toBe(retained);
      expect(invoke.mock.calls.filter(([command]) => command === "read_log_tail")).toHaveLength(1);
      expect(
        invoke.mock.calls.filter(([command]) => command === "open_outside_preview_in_default_app"),
      ).toHaveLength(state === "rejected" ? 1 : 0);
    },
  );

  it("retains unavailable errors without creating successful visits", async () => {
    const result = store();
    invoke.mockRejectedValue(new Error("transport unavailable"));
    await result.dispatch(openFile({ path, source: "project" }));
    expect(selectActiveTab(result.getState())).toMatchObject({
      snapshot: { state: "unavailable" },
    });
    expect(result.getState().recents.entries).toEqual([]);
  });

  it.each(["navigation", "workspace", "abort"] as const)(
    "does not enroll late completion after %s",
    async (cause) => {
      const result = store();
      let finish!: (value: LogTailSnapshot) => void;
      invoke.mockImplementation(
        () =>
          new Promise<LogTailSnapshot>((resolve) => {
            finish = resolve;
          }),
      );
      const pending = result.dispatch(userOpenLogPreview({ workspace: "/ws", path }));
      if (cause === "navigation") result.dispatch(userTabActivated(null));
      if (cause === "workspace") {
        result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
        result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
      }
      if (cause === "abort") pending.abort();
      finish(snapshot());
      await pending;
      await Promise.resolve();
      expect(result.getState().recents.entries).toEqual([]);
      expect(result.getState().tabs.order).toEqual([]);
      expect(result.getState().tabs.documentViewHistory).toEqual([]);
    },
  );

  it("reserves navigation without recording a never-opened log and rejects the stale result", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path }));
    const first = selectActiveTab(result.getState())!;
    let finish!: (value: LogTailSnapshot) => void;
    invoke.mockImplementation(
      () =>
        new Promise<LogTailSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = result.dispatch(userOpenLogPreview({ workspace: "/ws", path: "/ws/next.log" }));
    expect(result.getState().tabs.documentViewHistory).toEqual([first.id]);
    result.dispatch(userOpenEditor());
    finish(snapshot({ path: "/ws/next.log" }));
    await pending;
    expect(result.getState().tabs.order).toEqual([first.id]);
    expect(result.getState().tabs.documentViewHistory).toEqual([first.id]);
    expect(selectActiveTab(result.getState())).toBe(first);
  });

  it("does not activate or enroll an old-workspace retained log", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path }));
    result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    result.dispatch(userTabActivated(null));
    result.dispatch(fileOpened({ path: "/other/current.md", source: "project" }));
    const before = result.getState().recents;
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path }));
    expect(result.getState().tabs.activeTabId).toBeNull();
    expect(result.getState().recents).toBe(before);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
