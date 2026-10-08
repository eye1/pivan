import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { startFileWatcherScope } from "../app/events/fileWatcher";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { makeGitDiffTab, makeProjectFileTab } from "./factories/tab";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { gitDetailsMounted, gitDetailsUnmounted } from "../features/git/state/gitSlice";
import { sidebarViewChanged, filesSubtabChanged } from "../store/slices/uiPrefsSlice";
import { tabOpened, userTabClosed } from "../features/editor/state/tabsSlice";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const disposers: Array<() => void> = [];
async function settle() {
  // A task boundary drains the complete promise chain, including obsolete
  // queued requests, without depending on a guessed microtask count.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  for (const dispose of disposers.splice(0)) dispose();
  await settle();
});
function fixture() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  const stop = startFileWatcherScope(store.getState, store.subscribe);
  disposers.push(stop);
  return { store, stop };
}
function lastInterests() {
  return vi.mocked(invoke).mock.calls.at(-1)?.[1];
}
it("derives balanced shared Git ownership without Sources observation or UI intent effects", async () => {
  const { store } = fixture();
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("sources"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  store.dispatch(gitDetailsMounted());
  store.dispatch(gitDetailsMounted());
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: true, liveWorkspaceFiles: [] },
  });
  store.dispatch(gitDetailsUnmounted());
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  store.dispatch(tabOpened(makeGitDiffTab()));
  store.dispatch(gitDetailsUnmounted());
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  store.dispatch(userTabClosed("git-diff:/src/file.ts"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
  expect(store.getState().uiPrefs.filesSubtab).toBe("sources");
  expect(store.getState().sourceBrowser.catalog).toEqual([]);
});
it("retains only exact open Workspace scratch files, never source aliases or source tabs", async () => {
  const { store } = fixture();
  store.dispatch(tabOpened(makeProjectFileTab({ id: "scratch", path: "/ws/tmp/task/view.md" })));
  store.dispatch(
    tabOpened(
      makeProjectFileTab({
        id: "source",
        kind: "source-file",
        path: "/ws/tmp/source-alias/code.ts",
      }),
    ),
  );
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: ["/ws/tmp/task/view.md"] },
  });
  store.dispatch(userTabClosed("scratch"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});
it("serializes admitted updates and discards obsolete A/B/A requests and stale cleanup", async () => {
  let finish!: () => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { store, stop } = fixture();
  await settle();
  store.dispatch(gitDetailsMounted());
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws-b" })));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  stop();
  const replacement = startFileWatcherScope(store.getState, store.subscribe);
  disposers.push(replacement);
  finish();
  await settle();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "set_file_watcher_interests",
      { workspaceRoot: "/ws", interests: { gitLive: false, liveWorkspaceFiles: [] } },
    ],
    [
      "set_file_watcher_interests",
      { workspaceRoot: "/ws", interests: { gitLive: true, liveWorkspaceFiles: [] } },
    ],
  ]);
  stop();
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  replacement();
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});
it("retains a failed control result, then reconciles on a new state observation", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(invoke).mockRejectedValueOnce(new Error("registration failed"));
  const { store } = fixture();
  await settle();
  expect(error).toHaveBeenCalledWith("File watcher scope update failed", expect.any(Error));
  store.dispatch(sidebarViewChanged("diff"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: true, liveWorkspaceFiles: [] },
  });
  error.mockRestore();
});
