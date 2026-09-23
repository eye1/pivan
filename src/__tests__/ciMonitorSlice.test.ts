import { describe, expect, it } from "vitest";
import {
  ciMonitorSlice,
  ciMonitorSnapshotReceived,
  ciMonitorSweepFinished,
  ciMonitorSweepStarted,
} from "../features/monitoring/state/ciMonitorSlice";
import type { CiMonitorRecord, WorkspaceCiMonitorRecord } from "../shared/monitoring";
import type { CiMonitorSnapshot } from "../shared/monitoring";

const taskPath = "/ws/epics/E0007/T0312-ci";

function baseRecord(overrides: Partial<CiMonitorRecord> = {}): CiMonitorRecord {
  return {
    taskPath,
    prRef: "https://github.com/acme/repo/pull/7",
    prUrl: "https://github.com/acme/repo/pull/7",
    prNumber: 7,
    headRefName: "feat",
    state: "passed",
    summary: "3 checks passed",
    checkedAt: "2026-06-19T00:00:00Z",
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

function workspaceHealth(
  overrides: Partial<WorkspaceCiMonitorRecord> = {},
): WorkspaceCiMonitorRecord {
  return {
    source: "harness-control",
    repository: "acme/pivan-workspace",
    branch: "main",
    state: "passed",
    summary: "Harness/control CI passed",
    checkedAt: "2026-06-19T00:01:00Z",
    runId: 42,
    runName: "Harness Guardrails",
    runUrl: "https://github.com/acme/pivan-workspace/actions/runs/42",
    headSha: "abc123",
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

function snapshot(overrides: Partial<CiMonitorSnapshot> = {}): CiMonitorSnapshot {
  return {
    workspaceRoot: "/ws",
    checkedAt: "2026-06-19T00:01:00Z",
    prRecords: [],
    workspaceHealth: workspaceHealth(),
    ...overrides,
  };
}

describe("ciMonitorSlice sweep/snapshot state transitions", () => {
  it("starts with no in-flight sweep, no last sweep, and no error", () => {
    const state = ciMonitorSlice.reducer(undefined, { type: "unknown" });
    expect(state.inFlight).toBe(false);
    expect(state.lastSweepAt).toBeNull();
    expect(state.lastError).toBeNull();
    expect(state.recordsByTaskPath).toEqual({});
    expect(state.workspaceHealth).toBeNull();
  });

  it("sweepStarted marks the sweep in-flight and clears any previous error", () => {
    const previous = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:00:00Z", error: "old failure" }),
    );
    expect(previous.inFlight).toBe(false);
    expect(previous.lastError).toBe("old failure");

    const state = ciMonitorSlice.reducer(previous, ciMonitorSweepStarted());
    expect(state.inFlight).toBe(true);
    expect(state.lastError).toBeNull();
    // lastSweepAt is preserved across a new sweep start.
    expect(state.lastSweepAt).toBe("2026-06-19T00:00:00Z");
  });

  it("sweepFinished success clears in-flight and records the checked-at timestamp", () => {
    const previous = ciMonitorSlice.reducer(undefined, ciMonitorSweepStarted());
    const state = ciMonitorSlice.reducer(
      previous,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:05:00Z" }),
    );
    expect(state.inFlight).toBe(false);
    expect(state.lastSweepAt).toBe("2026-06-19T00:05:00Z");
    expect(state.lastError).toBeNull();
  });

  it("sweepFinished with an error records the error message and timestamp", () => {
    const previous = ciMonitorSlice.reducer(undefined, ciMonitorSweepStarted());
    const state = ciMonitorSlice.reducer(
      previous,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:05:00Z", error: "gh auth failed" }),
    );
    expect(state.inFlight).toBe(false);
    expect(state.lastSweepAt).toBe("2026-06-19T00:05:00Z");
    expect(state.lastError).toBe("gh auth failed");
  });

  it("sweepFinished treats an explicit null error as no error", () => {
    const state = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:05:00Z", error: null }),
    );
    expect(state.lastError).toBeNull();
  });

  it("snapshotReceived clears in-flight and any previous sweep error", () => {
    const previous = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:00:00Z", error: "old failure" }),
    );
    const state = ciMonitorSlice.reducer(
      previous,
      ciMonitorSnapshotReceived(snapshot({ checkedAt: "2026-06-19T00:06:00Z" })),
    );
    expect(state.inFlight).toBe(false);
    expect(state.lastError).toBeNull();
    expect(state.lastSweepAt).toBe("2026-06-19T00:06:00Z");
  });

  it("snapshotReceived replaces the entire records-by-task map rather than merging", () => {
    const first = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSnapshotReceived(
        snapshot({
          prRecords: [baseRecord({ taskPath: "/ws/A" }), baseRecord({ taskPath: "/ws/B" })],
        }),
      ),
    );
    expect(Object.keys(first.recordsByTaskPath).sort()).toEqual(["/ws/A", "/ws/B"]);

    const second = ciMonitorSlice.reducer(
      first,
      ciMonitorSnapshotReceived(snapshot({ prRecords: [baseRecord({ taskPath: "/ws/C" })] })),
    );
    // /ws/A and /ws/B are gone; only /ws/C remains (replacement, not merge).
    expect(Object.keys(second.recordsByTaskPath)).toEqual(["/ws/C"]);
  });

  it("snapshotReceived persists workspace health independently of PR records", () => {
    const state = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSnapshotReceived(
        snapshot({
          prRecords: [baseRecord({ state: "passed" })],
          workspaceHealth: workspaceHealth({ state: "failed", summary: "harness failed" }),
        }),
      ),
    );
    expect(state.recordsByTaskPath[taskPath].state).toBe("passed");
    expect(state.workspaceHealth?.state).toBe("failed");
    expect(state.workspaceHealth?.summary).toBe("harness failed");
  });

  it("sweepFinished without a fresh snapshot marks stale failed local harness status unknown", () => {
    const previous = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSnapshotReceived(
        snapshot({
          checkedAt: "2026-06-19T00:01:00Z",
          workspaceHealth: workspaceHealth({
            source: "local-harness",
            repository: null,
            state: "failed",
            summary: "Local harness checks failed: old invalid task state",
            checkedAt: "2026-06-19T00:01:00Z",
            runId: null,
            runName: "Local harness checks",
            runUrl: null,
            failingChecks: [
              {
                name: "Harness validation",
                status: "completed",
                conclusion: "failure",
                detailsUrl: null,
              },
            ],
            error: "missing checklist.md",
          }),
        }),
      ),
    );

    const state = ciMonitorSlice.reducer(
      previous,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:05:00Z" }),
    );

    expect(state.workspaceHealth).toMatchObject({
      source: "local-harness",
      state: "unknown",
      checkedAt: "2026-06-19T00:05:00Z",
      error: null,
      failingChecks: [],
    });
    expect(state.workspaceHealth?.summary).toContain("without a fresh snapshot");
  });

  it("sweepFinished error marks stale local harness status unavailable with a fresh timestamp", () => {
    const previous = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSnapshotReceived(
        snapshot({
          checkedAt: "2026-06-19T00:01:00Z",
          workspaceHealth: workspaceHealth({
            source: "local-harness",
            repository: null,
            state: "failed",
            checkedAt: "2026-06-19T00:01:00Z",
            runId: null,
            runName: "Local harness checks",
            runUrl: null,
            error: "old failure",
          }),
        }),
      ),
    );

    const state = ciMonitorSlice.reducer(
      previous,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:06:00Z", error: "listen boom" }),
    );

    expect(state.workspaceHealth).toMatchObject({
      source: "local-harness",
      state: "unavailable",
      checkedAt: "2026-06-19T00:06:00Z",
      error: "listen boom",
      failingChecks: [],
      pendingChecks: [],
    });
  });

  it("snapshotReceived replaces a previous unavailable local harness state with a passing snapshot", () => {
    const failed = ciMonitorSlice.reducer(
      undefined,
      ciMonitorSnapshotReceived(
        snapshot({
          checkedAt: "2026-06-19T00:01:00Z",
          workspaceHealth: workspaceHealth({
            source: "local-harness",
            repository: null,
            state: "failed",
            checkedAt: "2026-06-19T00:01:00Z",
            runId: null,
            runName: "Local harness checks",
            runUrl: null,
            error: "old failure",
          }),
        }),
      ),
    );
    const unavailable = ciMonitorSlice.reducer(
      failed,
      ciMonitorSweepFinished({ checkedAt: "2026-06-19T00:06:00Z", error: "listen boom" }),
    );
    expect(unavailable.workspaceHealth?.state).toBe("unavailable");

    const state = ciMonitorSlice.reducer(
      unavailable,
      ciMonitorSnapshotReceived(
        snapshot({
          checkedAt: "2026-06-19T00:07:00Z",
          workspaceHealth: workspaceHealth({
            source: "local-harness",
            repository: null,
            state: "passed",
            summary: "Local harness check passed: harness validation",
            checkedAt: "2026-06-19T00:07:00Z",
            runId: null,
            runName: "Local harness checks",
            runUrl: null,
            error: null,
          }),
        }),
      ),
    );

    expect(state.workspaceHealth).toMatchObject({
      source: "local-harness",
      state: "passed",
      checkedAt: "2026-06-19T00:07:00Z",
      error: null,
    });
    expect(state.workspaceHealth?.summary).toContain("passed");
  });
});
