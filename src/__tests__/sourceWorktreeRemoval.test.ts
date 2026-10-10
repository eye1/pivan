import { beforeEach, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { removeWorktreeRequestSet } from "../features/workspace/state/modalSlice";
import { worktreeRemoval } from "../app/commands/fileEntryThunks";
import * as service from "../services/sourceBrowser";
vi.mock("../services/sourceBrowser");
const checkout: service.SourceCheckout = {
  path: "/worktrees/repo/task",
  repository: "repo",
  name: "task",
  kind: "worktree",
};
const eligible: service.SourceWorktreeResult = {
  state: "eligible",
  workspace: "/ws",
  checkout: checkout.path,
  repository: "repo",
  branch: "feature",
  reason: "safe",
  token: "a".repeat(64),
};
function setup() {
  const store = createTestStore({
    sourceBrowser: {
      ...sourceBrowserSlice.getInitialState(),
      workspaceRoot: "/ws",
      catalog: [checkout],
    },
  });
  store.dispatch(
    removeWorktreeRequestSet({
      id: "first",
      workspace: "/ws",
      checkout,
      generation: 0,
      operation: "idle",
      result: eligible,
      error: null,
    }),
  );
  return store;
}
beforeEach(() => vi.resetAllMocks());

it("deduplicates confirmation, keeps state on transport failure and never uses folder deletion", async () => {
  const store = setup();
  let reject!: (error: Error) => void;
  vi.mocked(service.removeSourceWorktree).mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const first = store.dispatch(worktreeRemoval("remove"));
  await store.dispatch(worktreeRemoval("remove"));
  expect(service.removeSourceWorktree).toHaveBeenCalledTimes(1);
  store.dispatch(removeWorktreeRequestSet(null));
  expect(store.getState().modal.removeWorktreeRequest).not.toBeNull();
  reject(new Error("native unavailable; reconcile"));
  await first;
  expect(store.getState().sourceBrowser.catalog).toEqual([checkout]);
  expect(store.getState().modal.removeWorktreeRequest?.error).toContain("native unavailable");
  expect(store.getState().modal.removeWorktreeRequest?.operation).toBe("idle");
  expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
  expect(service.deleteSourceEntry).not.toHaveBeenCalled();
});

it("drops stale completion after workspace switch without retargeting or refreshing the replacement", async () => {
  const store = setup();
  let finish!: (result: service.SourceWorktreeResult) => void;
  vi.mocked(service.removeSourceWorktree).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = store.dispatch(worktreeRemoval("remove"));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/replacement" })));
  finish({ ...eligible, state: "removed" });
  await pending;
  expect(store.getState().sourceBrowser.workspaceRoot).toBe("/replacement");
  expect(store.getState().modal.removeWorktreeRequest).toBeNull();
  expect(service.readSourceCatalog).not.toHaveBeenCalled();
});

it("refuses a stale catalog generation without native mutation", async () => {
  const store = setup();
  store.dispatch(sourceBrowserSlice.actions.worktreeRemoved(checkout.path));
  await store.dispatch(worktreeRemoval("remove"));
  expect(service.removeSourceWorktree).not.toHaveBeenCalled();
  expect(store.getState().modal.removeWorktreeRequest?.error).toContain("Source identity changed");
});

it.each([
  { token: "" },
  { workspace: "/wrong" },
  { checkout: "/wrong" },
  { repository: "other" },
  { state: "failed" as const },
])("rejects invalid inspected eligibility %j before mutation", async (invalid) => {
  const store = setup();
  store.dispatch(
    removeWorktreeRequestSet({
      ...store.getState().modal.removeWorktreeRequest!,
      result: { ...eligible, ...invalid },
    }),
  );
  await store.dispatch(worktreeRemoval("remove"));
  expect(service.removeSourceWorktree).not.toHaveBeenCalled();
});

it("does not publish an old response into a replacement dialog", async () => {
  const store = setup();
  let finish!: (result: service.SourceWorktreeResult) => void;
  vi.mocked(service.inspectSourceWorktree).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const checking = store.dispatch(worktreeRemoval("inspect"));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/replacement" })));
  store.dispatch(
    removeWorktreeRequestSet({
      id: "replacement",
      workspace: "/replacement",
      checkout,
      generation: 1,
      operation: "idle",
      result: null,
      error: null,
    }),
  );
  finish(eligible);
  await checking;
  expect(store.getState().modal.removeWorktreeRequest).toMatchObject({
    id: "replacement",
    operation: "idle",
    result: null,
    error: null,
  });
});

it("does not turn a mismatched native result into success", async () => {
  const store = setup();
  vi.mocked(service.removeSourceWorktree).mockResolvedValue({
    ...eligible,
    state: "removed",
    checkout: "/wrong",
  });
  await store.dispatch(worktreeRemoval("remove"));
  expect(store.getState().sourceBrowser.catalog).toEqual([checkout]);
  expect(store.getState().modal.removeWorktreeRequest?.error).toContain("result identity");
});
