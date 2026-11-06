import {
  currentRepositoryContexts,
  monitoredRepository,
} from "../../features/monitoring/domain/branchHealth";
import type {
  BranchHealthSnapshot,
  ProtectedBranchCi,
  RemoteCiMonitorSnapshot,
} from "../../shared/monitoring";

import { describeRemoteCiIndicator } from "../../features/monitoring/domain/remoteCiIndicator";

export function describeIndicator(
  input: Omit<Parameters<typeof describeRemoteCiIndicator>[0], "time"> & { now?: number },
) {
  return describeRemoteCiIndicator({
    ...input,
    time: { now: input.now ?? Date.parse("2026-11-05T20:02:00Z"), parse: Date.parse },
  });
}

export function protectedBranch(overrides: Partial<ProtectedBranchCi> = {}): ProtectedBranchCi {
  const row: ProtectedBranchCi = {
    repository: "example/source",
    branch: "main",
    revision: "a".repeat(40),
    state: "failed",
    checkedAt: "2026-11-05T20:00:00Z",
    error: null,
    commitUrl: `https://github.com/example/source/commit/${"a".repeat(40)}`,
    failures: {
      "workflow:1": {
        scope: "workflow:1",
        name: "Optional tests",
        state: "failed",
        revision: "a".repeat(40),
        runId: 10,
        attempt: 1,
        url: "https://github.com/example/source/actions/runs/10",
      },
    },
    outcomes: {},
    ...overrides,
  };
  if (overrides.commitUrl === undefined)
    row.commitUrl = row.revision
      ? `https://github.com/${row.repository}/commit/${row.revision}`
      : undefined;
  // UI-only positive fixtures still carry an explicit synthetic current result;
  // a bare passing state/empty observations must not become a real green badge.
  if (row.state === "passed" && overrides.outcomes === undefined)
    row.outcomes = {
      "workflow:1": {
        scope: "workflow:1",
        name: "Optional tests",
        state: "passed",
        revision: row.revision ?? "",
        runId: 20,
        attempt: 1,
        url: `https://github.com/${row.repository}/actions/runs/20`,
      },
    };
  return row;
}

export function branchSnapshot(rows = [protectedBranch()], root = "/ws"): RemoteCiMonitorSnapshot {
  const repositories: BranchHealthSnapshot["repositories"] = [];
  for (const row of rows) {
    let repo = repositories.find((value) => value.repository === row.repository);
    if (!repo) {
      repo = {
        repository: row.repository,
        error: null,
        branches: {},
        contexts: {},
        eligibility: { state: "active", checkedAt: "2026-11-05T20:00:00Z", references: [] },
      };
      repositories.push(repo);
    }
    repo.branches[row.branch] = row;
  }
  const current = repositories.flatMap(currentRepositoryContexts);
  const raw: BranchHealthSnapshot = {
    schemaVersion: 2,
    selectionIncomplete: false,
    workspace: root,
    checkedAt: "2026-11-05T20:00:00Z",
    repositories,
    tasks: [],
    error: null,
    summary: {
      enrolledRepositories: repositories.length,
      activeRepositories: repositories.filter(monitoredRepository).length,
      retained: 0,
      notConfigured: rows.filter((row) => row.state === "not-configured").length,
      branches: current.length,
      attention: current.filter((row) => row.state === "failed" || Object.keys(row.failures).length)
        .length,
      pending: current.filter((row) => row.state === "pending").length,
      unavailable: current.filter((row) => row.state === "unavailable").length,
    },
  };
  return {
    workspaceRoot: root,
    checkedAt: raw.checkedAt,
    state: "unknown",
    summary: "Protected-branch CI",
    active: 0,
    resolved: 0,
    failed: 0,
    unavailable: 0,
    mergePending: 0,
    changedTasks: 0,
    raw,
    error: null,
  };
}
