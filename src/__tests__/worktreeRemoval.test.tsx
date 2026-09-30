import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { worktreeRemoval } from "../app/commands/fileEntryThunks";
import { DeleteEntryModal } from "../features/workspace/ui/DeleteEntryModal";
import { removeWorktreeRequestSet } from "../features/workspace/state/modalSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import * as sourceService from "../services/sourceBrowser";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

vi.mock("../services/sourceBrowser");

const checkout: sourceService.SourceCheckout = {
  path: "/worktrees/app/task",
  kind: "worktree",
  name: "task",
  repository: "app",
};
const eligible: sourceService.SourceWorktreeResult = {
  state: "eligible",
  workspace: "/ws",
  checkout: checkout.path,
  repository: "app",
  branch: "verified-branch",
  reason: "Fresh checks passed",
  token: "a".repeat(64),
};
const refused: sourceService.SourceWorktreeResult = {
  ...eligible,
  state: "refused",
  branch: "",
  token: "",
  reason: "Workspace resource admission busy; holder not identified. Choose Recheck.",
};

function setup() {
  const store = createTestStore({
    sourceBrowser: {
      ...sourceBrowserSlice.getInitialState(),
      workspaceRoot: "/ws",
      catalog: [checkout],
      selected: checkout.path,
    },
  });
  store.dispatch(
    removeWorktreeRequestSet({
      id: "request-1",
      workspace: "/ws",
      checkout,
      generation: 0,
      busy: false,
      result: null,
      error: null,
    }),
  );
  return store;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
});

describe("worktree removal fresh recheck", () => {
  it("keeps unresolved legacy ownership disabled, then shows the verified branch without auto-removing", async () => {
    const store = setup();
    const legacyRefusal = {
      ...refused,
      reason:
        "Legacy worktree needs one unique canonical task repository association; reconcile missing or conflicting task metadata, then Recheck",
    };
    vi.mocked(sourceService.inspectSourceWorktree)
      .mockResolvedValueOnce(legacyRefusal)
      .mockResolvedValueOnce(eligible);
    render(
      <Provider store={store}>
        <DeleteEntryModal />
      </Provider>,
    );
    await screen.findByText(legacyRefusal.reason);
    const remove = screen.getByRole("button", { name: "Remove worktree" });
    expect(remove).toBeDisabled();
    fireEvent.click(remove);
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await screen.findByText("verified-branch");
    expect(remove).not.toBeDisabled();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(store.getState().modal.removeWorktreeRequest).toBeNull();
    expect(store.getState().sourceBrowser.catalog).toEqual([checkout]);
    expect(store.getState().sourceBrowser.selected).toBe(checkout.path);
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });

  it("rechecks branch-drift refusals and displays the verified current branch", async () => {
    const store = setup();
    const driftRefusal = {
      ...refused,
      reason:
        "repositories: worktree has no unique canonical task repository association; reconcile this task's metadata, then Recheck the selected worktree",
    };
    const currentBranch = { ...eligible, branch: "t0994-reviewed-execution-time-repairs" };
    vi.mocked(sourceService.inspectSourceWorktree)
      .mockResolvedValueOnce(driftRefusal)
      .mockResolvedValueOnce(currentBranch);
    render(
      <Provider store={store}>
        <DeleteEntryModal />
      </Provider>,
    );
    await screen.findByText(driftRefusal.reason);
    const remove = screen.getByRole("button", { name: "Remove worktree" });
    expect(remove).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await screen.findByText("t0994-reviewed-execution-time-repairs");
    expect(screen.queryByText("verified-branch")).toBeNull();
    expect(remove).not.toBeDisabled();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });

  it("recovers from initial busy without auto-removing, clears old permission on error, and cancels", async () => {
    const store = setup();
    const pending = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree)
      .mockResolvedValueOnce(refused)
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error("helper unavailable"))
      .mockResolvedValueOnce(eligible);
    render(
      <Provider store={store}>
        <DeleteEntryModal />
      </Provider>,
    );
    await screen.findByText(refused.reason);
    expect(screen.getByText("Not yet verified")).toBeDefined();
    const recheck = screen.getByRole("button", { name: "Recheck" });
    const remove = screen.getByRole("button", { name: "Remove worktree" });
    expect(remove).toBeDisabled();
    fireEvent.click(recheck);
    fireEvent.click(recheck);
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(recheck).toBeDisabled();
    expect(remove).toBeDisabled();
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve(eligible));
    expect(remove).not.toBeDisabled();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    fireEvent.click(recheck);
    await screen.findByText(/helper unavailable/);
    expect(remove).toBeDisabled();
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    await store.dispatch(worktreeRemoval("remove"));
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    fireEvent.click(recheck);
    await waitFor(() => expect(remove).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(store.getState().modal.removeWorktreeRequest).toBeNull();
    expect(store.getState().sourceBrowser.selected).toBe(checkout.path);
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });

  it("coalesces concurrent inspection and removal commands", async () => {
    const store = setup();
    const check = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(check.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    await store.dispatch(worktreeRemoval("inspect"));
    await store.dispatch(worktreeRemoval("remove"));
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalledTimes(1);
    check.resolve(eligible);
    await checking;
    const removal = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.removeSourceWorktree).mockReturnValue(removal.promise);
    const removing = store.dispatch(worktreeRemoval("remove"));
    await store.dispatch(worktreeRemoval("remove"));
    await store.dispatch(worktreeRemoval("inspect"));
    expect(sourceService.removeSourceWorktree).toHaveBeenCalledTimes(1);
    expect(sourceService.removeSourceWorktree).toHaveBeenCalledWith(
      "/ws",
      checkout.path,
      eligible.token,
    );
    removal.resolve(refused);
    await removing;
    expect(store.getState().modal.removeWorktreeRequest?.result?.state).toBe("refused");
  });

  it("rejects eligibility when the catalog changes during inspection", async () => {
    const store = setup();
    const check = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(check.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    store.dispatch(sourceBrowserSlice.actions.worktreeRemoved(checkout.path));
    check.resolve(eligible);
    await checking;
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(store.getState().modal.removeWorktreeRequest?.error).toContain(
      "Source identity changed",
    );
    await store.dispatch(worktreeRemoval("inspect"));
    await store.dispatch(worktreeRemoval("remove"));
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalledTimes(1);
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });

  it("rejects a mismatched response and ignores late results after workspace replacement", async () => {
    const store = setup();
    vi.mocked(sourceService.inspectSourceWorktree).mockResolvedValue({
      ...eligible,
      checkout: "/other",
    });
    await store.dispatch(worktreeRemoval("inspect"));
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(store.getState().modal.removeWorktreeRequest?.error).toContain("identity");
    const check = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(check.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    check.resolve(eligible);
    await checking;
    expect(store.getState().modal.removeWorktreeRequest).toBeNull();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });
});
