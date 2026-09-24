import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  markNativeGitSyncAttempt,
  startScheduledHarnessGitRefresh,
  stopScheduledHarnessGitRefresh,
} from "../features/git/state/harnessGitRefreshScheduler";

const HARNESS_REFRESH_INTERVAL_MS = 60_000;
const HARNESS_REFRESH_SKIP_WINDOW_MS = 60_000;
const SCHEDULED_REFRESH_REASON = "scheduled-refresh";

const { mockIsNativePiGitSyncEnabled, mockRunHarnessGitCleanup, mockRequestStaleCleanup } =
  vi.hoisted(() => ({
    mockIsNativePiGitSyncEnabled: vi.fn(() => true),
    mockRunHarnessGitCleanup: vi.fn((payload: { reasonPath: string }) => ({
      type: "git/runHarnessCleanup",
      payload,
    })),
    mockRequestStaleCleanup: vi.fn(() => Promise.resolve()),
  }));

vi.mock("../store/selectors/uiPrefsSelectors", () => ({
  selectWorkspaceAutoSyncEnabled: () => mockIsNativePiGitSyncEnabled(),
}));

vi.mock("../lib/performanceTrace", () => ({
  tracePerformance: vi.fn(),
}));

vi.mock("../store/staleDevProcessCleanupScheduler", () => ({
  requestStaleDevProcessCleanup: (...args: unknown[]) =>
    (mockRequestStaleCleanup as (...values: unknown[]) => unknown)(...args),
}));

type State = {
  workspace: { summary: { root: string | null } | null };
  git: { isGitSyncRunning: boolean };
};

function makeGetState(overrides: Partial<State> = {}) {
  const base: State = {
    workspace: { summary: { root: "/ws" } },
    git: { isGitSyncRunning: false },
  };
  const merged = {
    ...base,
    ...overrides,
    workspace: { ...base.workspace, ...overrides.workspace },
  };
  return () => merged as never;
}

describe("harnessGitRefreshScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    vi.clearAllMocks();
    mockIsNativePiGitSyncEnabled.mockReturnValue(true);
    stopScheduledHarnessGitRefresh();
  });

  afterEach(() => {
    stopScheduledHarnessGitRefresh();
    vi.useRealTimers();
  });

  it("does not start an interval when native git sync is disabled for the build", () => {
    mockIsNativePiGitSyncEnabled.mockReturnValue(false);
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS * 3);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches a scheduled cleanup roughly once per minute when a workspace is loaded", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({ reasonPath: SCHEDULED_REFRESH_REASON });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/runHarnessCleanup",
      payload: { reasonPath: SCHEDULED_REFRESH_REASON },
    });
    expect(mockRequestStaleCleanup).toHaveBeenCalledWith(dispatch, "/ws", {
      reason: SCHEDULED_REFRESH_REASON,
    });

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(2);
  });

  it("skips a tick that falls within the 60-second window after a recent sync attempt", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    // First tick fires after 60s (no prior attempt).
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    // Mark a recent attempt (e.g. a Pi turn-done flush) 30s after the first tick.
    vi.advanceTimersByTime(30_000);
    markNativeGitSyncAttempt();

    // Next tick lands within 60s of that attempt and is skipped.
    vi.advanceTimersByTime(HARNESS_REFRESH_SKIP_WINDOW_MS - 30_000);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    // The following tick is past the skip window and runs.
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(2);
  });

  it("marks the last attempt timestamp so a prior flush suppresses the next scheduled tick", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    // A Pi turn-done flush happens 10s before the first scheduled tick.
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS - 10_000);
    markNativeGitSyncAttempt();

    // First scheduled tick is within the skip window -> skipped.
    vi.advanceTimersByTime(10_000);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();

    // 60s after the flush attempt, a tick runs.
    vi.advanceTimersByTime(HARNESS_REFRESH_SKIP_WINDOW_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch scheduled cleanup before a workspace root is loaded", () => {
    const dispatch = vi.fn();
    const getState = makeGetState({ workspace: { summary: { root: null } } });
    startScheduledHarnessGitRefresh(dispatch as never, getState, mockRunHarnessGitCleanup as never);

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS * 3);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
  });

  it("does not dispatch scheduled cleanup when a sync is already running", () => {
    const dispatch = vi.fn();
    const getState = makeGetState({ git: { isGitSyncRunning: true } });
    startScheduledHarnessGitRefresh(dispatch as never, getState, mockRunHarnessGitCleanup as never);

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS * 3);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
  });

  it("stops the interval on teardown so no further ticks dispatch", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    stopScheduledHarnessGitRefresh();
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS * 5);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
  });

  it("restarts the interval when started again without double-firing", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );

    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
  });

  it("stopScheduledHarnessGitRefresh clears the interval and last-attempt timestamp", () => {
    const dispatch = vi.fn();
    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );
    markNativeGitSyncAttempt();

    stopScheduledHarnessGitRefresh();
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS * 3);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();

    startScheduledHarnessGitRefresh(
      dispatch as never,
      makeGetState(),
      mockRunHarnessGitCleanup as never,
    );
    vi.advanceTimersByTime(HARNESS_REFRESH_INTERVAL_MS);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
  });
});
