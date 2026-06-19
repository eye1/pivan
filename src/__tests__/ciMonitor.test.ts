import { describe, expect, it } from "vitest";
import { collectTrackedPrTasks } from "../lib/ciMonitor";
import {
  ciMonitorSlice,
  ciMonitorRecordUpdated,
  ciMonitorTaskCleared,
} from "../store/slices/ciMonitorSlice";
import type { CiMonitorRecord, WorkspaceSummary } from "../types";

const taskPath = "/ws/epics/E0007/T312-ci-failure-monitoring";

function record(overrides: Partial<CiMonitorRecord>): CiMonitorRecord {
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

function workspace(): WorkspaceSummary {
  return {
    root: "/ws",
    repos: [{ name: "repohub-gui", path: "/ws/repos/repohub-gui", isGitRepo: true }],
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: null,
        tasks: [
          {
            id: "T312",
            slug: "ci-failure-monitoring",
            path: taskPath,
            hasChecklist: true,
            latestVersion: "v1",
            statusText: "🟡 In progress",
            progressText: "70%",
            progressPercent: 70,
            lock: null,
            kanban: {
              modeType: "Dispatcher-managed",
              autonomyLevel: "A3",
              ownerSession: null,
              lastUpdated: null,
              currentLane: "Review/PR",
              substate: "Running",
              returnCount: 0,
              targetReturnLane: null,
              repos: ["repohub-gui"],
              baseBranch: "origin/main",
              featureBranch: "feature",
              pr: null,
              prUrl: "https://github.com/acme/repo/pull/7",
              prNumber: "#7",
              prState: "open",
              prCi: "pending",
              prTaskLink: null,
              deployTarget: "none",
              guardrails: [],
              handoffNextAction: null,
              handoffResumePrompt: null,
              handoffEvidence: null,
              transitions: [],
              pushback: null,
              scheduler: null,
              warnings: [],
            },
          },
          {
            id: "T001",
            slug: "done-task",
            path: "/ws/epics/E0007/T001-done-task",
            hasChecklist: true,
            latestVersion: "v1",
            statusText: "✅ Done",
            progressText: "100%",
            progressPercent: 100,
            lock: null,
            kanban: null,
          },
        ],
      },
    ],
  };
}

describe("ciMonitor", () => {
  it("collects active tasks with PR metadata and repo cwd", () => {
    expect(collectTrackedPrTasks(workspace())).toEqual([
      {
        taskPath,
        prRef: "https://github.com/acme/repo/pull/7",
        repoPath: "/ws/repos/repohub-gui",
      },
    ]);
  });

  it("records failing, unavailable, and recovered CI states without stale duplicates", () => {
    let state = ciMonitorSlice.reducer(
      undefined,
      ciMonitorRecordUpdated(
        record({
          state: "failed",
          summary: "1 failing check",
          failingChecks: [
            {
              name: "Harness Guardrails",
              status: "COMPLETED",
              conclusion: "FAILURE",
              detailsUrl: "https://example.test/log",
            },
          ],
        }),
      ),
    );
    expect(state.recordsByTaskPath[taskPath].state).toBe("failed");
    expect(state.recordsByTaskPath[taskPath].failingChecks[0].detailsUrl).toContain("example.test");

    state = ciMonitorSlice.reducer(
      state,
      ciMonitorRecordUpdated(
        record({
          state: "unavailable",
          summary: "CI monitor unavailable",
          prUrl: null,
          prNumber: null,
          headRefName: null,
          error: "gh pr view failed: authentication required",
        }),
      ),
    );
    expect(state.recordsByTaskPath[taskPath].state).toBe("unavailable");
    expect(state.recordsByTaskPath[taskPath].error).toContain("authentication required");

    state = ciMonitorSlice.reducer(
      state,
      ciMonitorRecordUpdated(record({ state: "passed", summary: "3 checks passed" })),
    );
    expect(state.recordsByTaskPath[taskPath].state).toBe("passed");
    expect(state.recordsByTaskPath[taskPath].failingChecks).toEqual([]);

    state = ciMonitorSlice.reducer(state, ciMonitorTaskCleared({ taskPath }));
    expect(state.recordsByTaskPath[taskPath]).toBeUndefined();
  });
});
