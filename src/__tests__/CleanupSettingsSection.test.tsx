import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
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
  systemTempSeconds: 86400,
};
import { applyCleanupPreferences } from "../features/preferences/state/cleanupPreferencesThunks";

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
  it("autosaves the latest valid draft after a pause without a save button", async () => {
    renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    expect(screen.queryByRole("button", { name: "Save cleanup periods" })).not.toBeInTheDocument();
    vi.useFakeTimers();
    try {
      native.mockResolvedValueOnce({
        revision: 1,
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 43200 },
      });
      fireEvent.change(field, { target: { value: "1" } });
      await act(async () => vi.advanceTimersByTime(300));
      fireEvent.change(field, { target: { value: "12" } });
      await act(async () => vi.advanceTimersByTime(499));
      expect(native).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(1));
      expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 43200 },
        expectedRevision: 0,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads five defaults; autosave commits only complete whole hours, without cleanup", async () => {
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
    vi.useFakeTimers();
    for (const invalid of ["", "0", "-1", "1.5", "87601"]) {
      fireEvent.change(worktree, { target: { value: invalid } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenCalledTimes(1);
    }
    fireEvent.change(worktree, { target: { value: "2" } });
    expect(native).toHaveBeenCalledTimes(1);
    native.mockResolvedValueOnce({
      revision: 1,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 7200 },
    });
    await act(async () => vi.advanceTimersByTime(500));
    vi.useRealTimers();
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

  it("shows System temp folder last and saves its period in hours", async () => {
    renderSection();
    const temp = await screen.findByRole("spinbutton", { name: "System temp folder (hours)" });
    expect(screen.getAllByRole("spinbutton").at(-1)).toBe(temp);
    expect(temp).toHaveValue(24);
    const policy = { ...DEFAULT_CLEANUP_POLICY, systemTempSeconds: 48 * 3600 };
    native.mockResolvedValueOnce({ revision: 1, policy });
    vi.useFakeTimers();
    try {
      fireEvent.change(temp, { target: { value: "48" } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
        policy,
        expectedRevision: 0,
      });
      expect(temp).toHaveValue(48);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the acknowledged policy after failed save; reopening reloads native state", async () => {
    const first = renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    native.mockRejectedValueOnce("disk read-only");
    vi.useFakeTimers();
    fireEvent.change(field, { target: { value: "12" } });
    await act(async () => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    await screen.findByRole("alert");
    expect(first.store.getState().uiPrefs.cleanup.value?.policy.worktreeSeconds).toBe(21600);
    expect(screen.queryByText("Cleanup periods saved.")).not.toBeInTheDocument();
    first.unmount();
    native.mockResolvedValueOnce({
      revision: 2,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 43200 },
    });
    renderSection(createTestStore());
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Task worktrees (hours)" })).toHaveValue(12),
    );
  });

  it("flushes a pending valid draft on dismissal", async () => {
    const view = renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    native.mockResolvedValueOnce({
      revision: 1,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 36000 },
    });
    fireEvent.change(field, { target: { value: "10" } });
    view.unmount();
    await waitFor(() =>
      expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 36000 },
        expectedRevision: 0,
      }),
    );
  });

  it("does not edit a stale snapshot when reopened during a pending save", async () => {
    const first = renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    let resolveSave!: (value: unknown) => void;
    native.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    fireEvent.change(field, { target: { value: "8" } });
    first.unmount();
    renderSection(first.store);
    const reopened = screen.getByRole("spinbutton", { name: "Task worktrees (hours)" });
    expect(reopened).toBeDisabled();
    await act(async () => {
      resolveSave({ revision: 1, policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 } });
    });
    expect(reopened).toBeEnabled();
    expect(reopened).toHaveValue(8);
  });

  it("serializes a newer draft against the acknowledged revision", async () => {
    renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    let resolveSave!: (value: unknown) => void;
    native.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    vi.useFakeTimers();
    try {
      fireEvent.change(field, { target: { value: "8" } });
      await act(async () => vi.advanceTimersByTime(500));
      fireEvent.change(field, { target: { value: "9" } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenCalledTimes(2);
      native.mockResolvedValueOnce({
        revision: 2,
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 32400 },
      });
      await act(async () => {
        resolveSave({ revision: 1, policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 } });
      });
      expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 32400 },
        expectedRevision: 1,
      });
      expect(field).toHaveValue(9);
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces boundary edits across fields and retains focus", async () => {
    renderSection();
    const worktree = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    const scratch = screen.getByRole("spinbutton", { name: "Disposable scratch (hours)" });
    await waitFor(() => expect(worktree).toHaveValue(6));
    vi.useFakeTimers();
    try {
      const policy = {
        ...DEFAULT_CLEANUP_POLICY,
        worktreeSeconds: 3600,
        disposableScratchSeconds: 87600 * 3600,
      };
      native.mockResolvedValueOnce({ revision: 1, policy });
      fireEvent.change(worktree, { target: { value: "1" } });
      scratch.focus();
      fireEvent.change(scratch, { target: { value: "87600" } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
        policy,
        expectedRevision: 0,
      });
      expect(scratch).toHaveFocus();
      expect(scratch).toHaveValue(87600);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not duplicate writes under StrictMode", async () => {
    renderWithProviders(
      <StrictMode>
        <CleanupSettingsSection />
      </StrictMode>,
      { store: createTestStore() },
    );
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    const count = native.mock.calls.length;
    vi.useFakeTimers();
    try {
      native.mockResolvedValueOnce({
        revision: 1,
        policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 },
      });
      fireEvent.change(field, { target: { value: "8" } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenCalledTimes(count + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not save a reverted or invalid draft after a delayed acknowledgment", async () => {
    renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    vi.useFakeTimers();
    try {
      fireEvent.change(field, { target: { value: "7" } });
      fireEvent.change(field, { target: { value: "6" } });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenCalledTimes(1);
      let resolveSave!: (value: unknown) => void;
      native.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSave = resolve;
          }),
      );
      fireEvent.change(field, { target: { value: "8" } });
      await act(async () => vi.advanceTimersByTime(500));
      fireEvent.change(field, { target: { value: "9" } });
      await act(async () => vi.advanceTimersByTime(500));
      fireEvent.change(field, { target: { value: "" } });
      await act(async () => {
        resolveSave({ revision: 1, policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 } });
      });
      await act(async () => vi.advanceTimersByTime(500));
      expect(native).toHaveBeenCalledTimes(2);
      expect(field).toHaveValue(null);
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByText("Cleanup periods saved.")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops after a revision conflict and requires a new edit after reload", async () => {
    renderSection();
    const field = await screen.findByRole("spinbutton", { name: "Task worktrees (hours)" });
    await waitFor(() => expect(field).toHaveValue(6));
    native.mockRejectedValueOnce("Cleanup settings changed; reload before saving");
    vi.useFakeTimers();
    fireEvent.change(field, { target: { value: "12" } });
    await act(async () => vi.advanceTimersByTime(500));
    await act(async () => vi.advanceTimersByTime(2000));
    expect(native).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    expect(screen.getByRole("alert")).toHaveTextContent("reload before saving");
    native.mockResolvedValueOnce({
      revision: 4,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 25200 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reload cleanup periods" }));
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Task worktrees (hours)" })).toHaveValue(7),
    );
    expect(native).toHaveBeenCalledTimes(3);
    vi.useFakeTimers();
    native.mockResolvedValueOnce({
      revision: 5,
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Task worktrees (hours)" }), {
      target: { value: "8" },
    });
    await act(async () => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    expect(native).toHaveBeenLastCalledWith("save_task_cleanup_preferences", {
      policy: { ...DEFAULT_CLEANUP_POLICY, worktreeSeconds: 28800 },
      expectedRevision: 4,
    });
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
