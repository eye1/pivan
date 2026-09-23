import type { CiMonitorRecord, WorkspaceCiMonitorRecord } from "../../shared/monitoring";
import type { CiMonitorSnapshot } from "../../shared/monitoring";

export function makeWorkspaceCiMonitorRecord(
  overrides: Partial<WorkspaceCiMonitorRecord> = {},
): WorkspaceCiMonitorRecord {
  return {
    source: "harness-control",
    repository: "acme/pivan-workspace",
    branch: "main",
    state: "passed",
    summary: "ok",
    checkedAt: "2026-06-19T00:00:00Z",
    runId: 1,
    runName: "CI",
    runUrl: "https://example.test/run/1",
    headSha: "abc",
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

export function makeCiMonitorRecord(overrides: Partial<CiMonitorRecord> = {}): CiMonitorRecord {
  return {
    taskPath: "/ws/epics/E0007-repohub-gui/T0312-ci",
    prRef: "https://github.com/acme/repo/pull/7",
    prUrl: "https://github.com/acme/repo/pull/7",
    prNumber: 7,
    headRefName: "feature",
    state: "pending",
    summary: "pending",
    checkedAt: "2026-06-19T00:00:00Z",
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

export function makeCiMonitorSnapshot(
  overrides: Partial<CiMonitorSnapshot> = {},
): CiMonitorSnapshot {
  return {
    workspaceRoot: "/ws",
    checkedAt: "2026-06-19T00:00:00Z",
    prRecords: [],
    workspaceHealth: makeWorkspaceCiMonitorRecord(),
    ...overrides,
  };
}
