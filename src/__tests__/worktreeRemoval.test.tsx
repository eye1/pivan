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
  repository: "",
  branch: "",
  token: "",
  reason: "Cleanup admission busy. Choose Recheck.",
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
      operation: "idle",
      result: null,
      error: null,
    }),
  );
  return store;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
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
describe("selected worktree removal recheck", () => {
  it("shows initial checking without implicit removal, then preserves identity throughout explicit removal", async () => {
    const store = setup();
    const inspection = deferred<sourceService.SourceWorktreeResult>();
    const removal = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(inspection.promise);
    vi.mocked(sourceService.removeSourceWorktree).mockReturnValue(removal.promise);
    vi.mocked(sourceService.readSourceCatalog).mockRejectedValue(new Error("refresh unavailable"));
    render(
      <Provider stabilityCheck="always" store={store}>
        <DeleteEntryModal />
      </Provider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Checking worktree…");
    expect(screen.getByText("Not yet verified")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("status").querySelector("[aria-hidden='true']")).not.toBeNull();
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(store.getState().modal.removeWorktreeRequest).not.toBeNull();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    await act(async () => inspection.resolve(eligible));
    const remove = screen.getByRole("button", { name: "Remove worktree" });
    expect(remove).not.toBeDisabled();
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(screen.getByRole("status")).toHaveTextContent("Removing worktree…");
    expect(screen.getByText(eligible.branch)).toBeInTheDocument();
    expect(screen.getByText(checkout.path)).toBeInTheDocument();
    expect(screen.queryByText("Not yet verified")).not.toBeInTheDocument();
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(store.getState().modal.removeWorktreeRequest?.operation).toBe("removing");
    expect(sourceService.removeSourceWorktree).toHaveBeenCalledTimes(1);
    expect(sourceService.removeSourceWorktree).toHaveBeenCalledWith(
      "/ws",
      checkout.path,
      eligible.token,
      "discard-worktree",
    );
    await act(async () =>
      removal.resolve({
        ...eligible,
        state: "removed",
        reason: "Worktree removed; refs preserved",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Worktree removed; refs preserved");
    expect(screen.getByRole("alert")).toHaveTextContent("removed, but Sources refresh failed");
    expect(screen.getByRole("status").querySelector("[aria-hidden='true']")).toBeNull();
    expect(screen.queryByRole("button", { name: "Recheck" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(store.getState().modal.removeWorktreeRequest).toBeNull();
  });

  it.each(["refused", "failed"] as const)(
    "settles a %s removal and allows only fresh rechecking",
    async (state) => {
      const store = setup();
      const removal = deferred<sourceService.SourceWorktreeResult>();
      vi.mocked(sourceService.inspectSourceWorktree).mockResolvedValue(eligible);
      vi.mocked(sourceService.removeSourceWorktree).mockReturnValue(removal.promise);
      render(
        <Provider stabilityCheck="always" store={store}>
          <DeleteEntryModal />
        </Provider>,
      );
      const remove = await screen.findByRole("button", { name: "Remove worktree" });
      await waitFor(() => expect(remove).not.toBeDisabled());
      fireEvent.click(remove);
      expect(screen.getByRole("status")).toHaveTextContent("Removing worktree…");
      await act(async () => removal.resolve({ ...refused, state }));
      expect(screen.getByRole("status")).toHaveTextContent(refused.reason);
      expect(screen.getByRole("status").querySelector("[aria-hidden='true']")).toBeNull();
      expect(remove).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
      await waitFor(() => expect(remove).not.toBeDisabled());
      expect(sourceService.removeSourceWorktree).toHaveBeenCalledTimes(1);
    },
  );
  it("rechecks busy admission, clears stale eligibility on failure and never auto-removes", async () => {
    const store = setup();
    const pending = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree)
      .mockResolvedValueOnce(refused)
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error("helper unavailable"))
      .mockResolvedValueOnce(eligible);
    render(
      <Provider stabilityCheck="always" store={store}>
        <DeleteEntryModal />
      </Provider>,
    );
    await screen.findByText(refused.reason);
    const recheck = screen.getByRole("button", { name: "Recheck" });
    const remove = screen.getByRole("button", { name: "Remove worktree" });
    expect(remove).toBeDisabled();
    fireEvent.click(recheck);
    fireEvent.click(recheck);
    fireEvent.click(remove);
    expect(recheck).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Checking worktree…");
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve(eligible));
    expect(remove).not.toBeDisabled();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Choose Remove worktree");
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
  it("coalesces concurrent inspect/remove calls and sends only the fresh token", async () => {
    const store = setup();
    const pending = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(pending.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    await store.dispatch(worktreeRemoval("inspect"));
    await store.dispatch(worktreeRemoval("remove"));
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalledTimes(1);
    pending.resolve(eligible);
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
      "discard-worktree",
    );
    removal.resolve(refused);
    await removing;
    expect(store.getState().modal.removeWorktreeRequest?.result?.state).toBe("refused");
  });
  it("rejects catalog changes during inspection", async () => {
    const store = setup();
    const pending = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(pending.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    store.dispatch(sourceBrowserSlice.actions.worktreeRemoved(checkout.path));
    pending.resolve(eligible);
    await checking;
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(store.getState().modal.removeWorktreeRequest?.error).toContain(
      "Source identity changed",
    );
    await store.dispatch(worktreeRemoval("remove"));
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
  });
  it("rejects response identity mismatch and ignores late results after workspace switch", async () => {
    const store = setup();
    vi.mocked(sourceService.inspectSourceWorktree).mockResolvedValue({
      ...eligible,
      checkout: "/other",
    });
    await store.dispatch(worktreeRemoval("inspect"));
    expect(store.getState().modal.removeWorktreeRequest?.result).toBeNull();
    expect(store.getState().modal.removeWorktreeRequest?.error).toContain("identity");
    const pending = deferred<sourceService.SourceWorktreeResult>();
    vi.mocked(sourceService.inspectSourceWorktree).mockReturnValue(pending.promise);
    const checking = store.dispatch(worktreeRemoval("inspect"));
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    pending.resolve(eligible);
    await checking;
    expect(store.getState().modal.removeWorktreeRequest).toBeNull();
  });
});
