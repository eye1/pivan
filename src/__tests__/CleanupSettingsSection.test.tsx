import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, act } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { CleanupSettingsSection } from "../features/preferences/ui/CleanupSettingsSection";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
const DEFAULT_CLEANUP_POLICY = {
  worktreeSeconds: 21600,
  disposableScratchSeconds: 21600,
  evidenceScratchSeconds: 604800,
  originBranchSeconds: 604800,
};
import { applyCleanupPreferences } from "../store/thunks/cleanupPreferencesThunks";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const native = vi.mocked(invoke);
const initial = () => ({ revision: 0, policy: { ...DEFAULT_CLEANUP_POLICY } });

beforeEach(() => {
  native.mockReset();
  native.mockResolvedValue(initial());
});

function renderSection(store = createTestStore()) {
  return { ...renderWithProviders(<CleanupSettingsSection />, { store }), store };
}

describe("cleanup Settings acknowledgment", () => {
  it("loads four defaults; only explicit save commits complete whole hours, without cleanup", async () => {
    renderSection();
    const worktree = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(worktree).toHaveValue(6));
    expect(screen.getByRole("spinbutton", { name: "Disposable scratch (hours)" })).toHaveValue(6);
    expect(
      screen.getByRole("spinbutton", { name: "Evidence and default scratch (hours)" }),
    ).toHaveValue(168);
    expect(screen.getByRole("spinbutton", { name: "Origin feature branches (hours)" })).toHaveValue(
      168,
    );
    const save = screen.getByRole("button", { name: "Save cleanup periods" });
    for (const invalid of ["", "0", "-1", "1.5", "87601"]) {
      fireEvent.change(worktree, { target: { value: invalid } });
      expect(save).toBeDisabled();
    }
    fireEvent.change(worktree, { target: { value: "2" } });
    expect(native).toHaveBeenCalledTimes(1);
    native.mockResolvedValueOnce({
      revision: 1,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 7200 },
    });
    fireEvent.click(save);
    await screen.findByText("Cleanup periods saved.");
    expect(native.mock.calls.map(([command]) => command)).toEqual([
      "get_task_cleanup_preferences",
      "save_task_cleanup_preferences",
    ]);
    expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 7200 },
      expectedRevision: 0,
    });
    expect(
      screen.getByRole("heading", { name: "Scheduled cleanup expiration" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Installation-wide across all workspaces/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Shortening a period can permanently delete/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Reopen a task before expiry/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Deleted content may not be recoverable/)).not.toBeInTheDocument();
  });

  it("keeps the acknowledged policy after failed save; reopening reloads native state", async () => {
    const first = renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    fireEvent.change(field, { target: { value: "12" } });
    native.mockRejectedValueOnce("disk read-only");
    fireEvent.click(screen.getByRole("button", { name: "Save cleanup periods" }));
    await screen.findByRole("alert");
    expect(first.store.getState().uiPrefs.cleanup.value?.policy.worktreeSeconds).toBe(21600);
    expect(screen.queryByText("Cleanup periods saved.")).not.toBeInTheDocument();
    first.unmount();
    native.mockResolvedValueOnce({
      revision: 2,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 43200 },
    });
    renderSection(createTestStore()); // fresh projection: restart cannot use old Redux/localStorage values
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Task worktrees (hours)" })).toHaveValue(12),
    );
  });

  it("read errors do not fabricate defaults, and reload can recover", async () => {
    native.mockRejectedValueOnce("malformed configuration");
    renderSection();
    await screen.findByRole("alert");
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload cleanup periods" }));
    await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
  });

  it("rejects stale read acknowledgments and refuses parallel IO during a save", async () => {
    const store = createTestStore();
    let resolveRead!: (value: unknown) => void;
    native.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        }),
    );
    const old = store.dispatch(applyCleanupPreferences());
    native.mockResolvedValueOnce({
      revision: 2,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 43200 },
    });
    await store.dispatch(applyCleanupPreferences());
    resolveRead(initial());
    await old;
    expect(store.getState().uiPrefs.cleanup.value?.revision).toBe(2);
    let resolveSave!: (value: unknown) => void;
    native.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const save = store.dispatch(applyCleanupPreferences({ ...DEFAULT_CLEANUP_POLICY }));
    const count = native.mock.calls.length;
    await store.dispatch(applyCleanupPreferences());
    expect(native.mock.calls.length).toBe(count);
    await act(async () => {
      resolveSave({ revision: 3, policy: DEFAULT_CLEANUP_POLICY });
      await save;
    });
    expect(store.getState().uiPrefs.cleanup.value?.revision).toBe(3);
  });
});
