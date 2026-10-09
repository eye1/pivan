import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFrontendSchedulerObservations } from "../lib/schedulerObservations";
import {
  requestStaleDevProcessCleanup,
  resetStaleDevProcessCleanupScheduler,
} from "../store/staleDevProcessCleanupScheduler";

const STALE_DEV_PROCESS_CLEANUP_COOLDOWN_MS = 10 * 60_000;
const STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY = "pivan.disable-stale-dev-process-cleanup";

const { mockCleanupStaleDevProcesses } = vi.hoisted(() => ({
  mockCleanupStaleDevProcesses: vi.fn(),
}));

vi.mock("../services/devProcessCleanup", () => ({
  cleanupStaleDevProcesses: (workspaceRoot: string) => mockCleanupStaleDevProcesses(workspaceRoot),
}));

vi.mock("../lib/performanceTrace", () => ({
  tracePerformance: vi.fn(),
}));

function okResult(overrides = {}) {
  return {
    disabled: false,
    stoppedGroupCount: 0,
    skippedGroupCount: 0,
    reclaimedRssKb: 0,
    errors: [],
    summary: "no safe stale dev-process groups stopped; skipped 0 non-safe group(s)",
    ...overrides,
  };
}

describe("staleDevProcessCleanupScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    vi.clearAllMocks();
    localStorage.clear();
    resetStaleDevProcessCleanupScheduler();
    mockCleanupStaleDevProcesses.mockResolvedValue(okResult());
  });

  afterEach(() => {
    resetStaleDevProcessCleanupScheduler();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("does not certify a resolved report containing errors or advance evidence for cooldown skips", async () => {
    const dispatch = vi.fn();
    mockCleanupStaleDevProcesses.mockResolvedValue(
      okResult({ errors: ["bounded execution error"] }),
    );
    await requestStaleDevProcessCleanup(dispatch as never, "/observation-fixture");
    const snapshot = () =>
      readFrontendSchedulerObservations().find(
        (cell) => cell.jobId === "process-cleanup" && cell.workspaceRoot === "/observation-fixture",
      )!;
    expect(snapshot().latest?.outcome).toBe("failure");
    const first = snapshot().latest;
    await requestStaleDevProcessCleanup(dispatch as never, "/observation-fixture");
    expect(snapshot().latest).toEqual(first);
    expect(mockCleanupStaleDevProcesses).toHaveBeenCalledTimes(1);
  });

  it("does not invoke cleanup before a workspace root is resolved", async () => {
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, null, { reason: "startup" });

    expect(mockCleanupStaleDevProcesses).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("honors the local opt-out setting", async () => {
    localStorage.setItem(STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY, "true");
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { bypassCooldown: true });

    expect(mockCleanupStaleDevProcesses).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("rate limits repeated automatic cleanup attempts", async () => {
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { reason: "scheduled" });
    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { reason: "scheduled" });
    expect(mockCleanupStaleDevProcesses).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(STALE_DEV_PROCESS_CLEANUP_COOLDOWN_MS);
    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { reason: "scheduled" });
    expect(mockCleanupStaleDevProcesses).toHaveBeenCalledTimes(2);
  });

  it("can bypass cooldown for startup cleanup", async () => {
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { reason: "scheduled" });
    await requestStaleDevProcessCleanup(dispatch as never, "/ws", {
      reason: "startup",
      bypassCooldown: true,
    });

    expect(mockCleanupStaleDevProcesses).toHaveBeenCalledTimes(2);
  });

  it("notifies concisely when stale groups are stopped", async () => {
    mockCleanupStaleDevProcesses.mockResolvedValue(
      okResult({
        stoppedGroupCount: 2,
        skippedGroupCount: 3,
        reclaimedRssKb: 4096,
        summary: "stopped 2 stale dev-process group(s), reclaimed 4.0 MB RSS",
      }),
    );
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { bypassCooldown: true });

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "uiPrefs/notificationPush",
        payload: expect.objectContaining({
          type: "info",
          message:
            "Cleaned stale dev processes: stopped 2 stale dev-process group(s), reclaimed 4.0 MB RSS",
        }),
      }),
    );
  });

  it("notifies when cleanup reports errors", async () => {
    mockCleanupStaleDevProcesses.mockResolvedValue(
      okResult({ errors: ["PGID 10: permission denied"] }),
    );
    const dispatch = vi.fn();

    await requestStaleDevProcessCleanup(dispatch as never, "/ws", { bypassCooldown: true });

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "uiPrefs/notificationPush",
        payload: expect.objectContaining({
          type: "warning",
          message: "Stale dev-process cleanup needs review: PGID 10: permission denied",
        }),
      }),
    );
  });
});
