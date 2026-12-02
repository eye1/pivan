import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCommitAndPushAction } from "../features/git/hooks/useCommitAndPushAction";

describe("useCommitAndPushAction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns initial idle state", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() => useCommitAndPushAction(onCommit));
    expect(result.current.isCommittingAll).toBe(false);
    expect(result.current.commitNotice).toBeNull();
  });

  it("sets busy state and info notice during commit", async () => {
    const onCommit = vi.fn().mockResolvedValue("Pushed 3 commits to origin/main");
    const { result } = renderHook(() => useCommitAndPushAction(onCommit));

    await act(async () => {
      const promise = result.current.handleCommitAndPushAll();
      await vi.advanceTimersByTimeAsync(70);
      await promise;
    });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(result.current.isCommittingAll).toBe(false);
    expect(result.current.commitNotice).toEqual({
      tone: "success",
      message: "Pushed 3 commits to origin/main",
    });
  });

  it("shows error notice when commit fails", async () => {
    const onCommit = vi.fn().mockRejectedValue(new Error("No git repo"));
    const { result } = renderHook(() => useCommitAndPushAction(onCommit));

    await act(async () => {
      const promise = result.current.handleCommitAndPushAll();
      await vi.advanceTimersByTimeAsync(70);
      await promise;
    });

    expect(result.current.isCommittingAll).toBe(false);
    expect(result.current.commitNotice).toEqual({
      tone: "error",
      message: "Failed to commit and push: No git repo",
    });
  });

  it("prevents concurrent commits while busy", async () => {
    const onCommit = vi.fn(() => new Promise<string>(() => {}));
    const { result } = renderHook(() => useCommitAndPushAction(onCommit));

    act(() => {
      result.current.handleCommitAndPushAll();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70);
    });

    expect(result.current.isCommittingAll).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleCommitAndPushAll();
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("auto-clears success notice after 4 seconds", async () => {
    const onCommit = vi.fn().mockResolvedValue("ok");
    const { result } = renderHook(() => useCommitAndPushAction(onCommit));

    await act(async () => {
      const promise = result.current.handleCommitAndPushAll();
      await vi.advanceTimersByTimeAsync(70);
      await promise;
    });

    expect(result.current.commitNotice).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(result.current.commitNotice).toBeNull();
  });

  it("replaces previous notice timeout when new commit is triggered", async () => {
    const onCommit = vi.fn().mockResolvedValueOnce("First").mockResolvedValueOnce("Second");

    const { result } = renderHook(() => useCommitAndPushAction(onCommit));

    await act(async () => {
      const promise = result.current.handleCommitAndPushAll();
      await vi.advanceTimersByTimeAsync(70);
      await promise;
    });
    expect(result.current.commitNotice?.message).toBe("First");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.commitNotice).not.toBeNull();

    await act(async () => {
      const promise = result.current.handleCommitAndPushAll();
      await vi.advanceTimersByTimeAsync(70);
      await promise;
    });
    expect(result.current.commitNotice?.message).toBe("Second");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.commitNotice).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.commitNotice).toBeNull();
  });
});
