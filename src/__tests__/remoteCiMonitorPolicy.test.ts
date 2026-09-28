import { describe, expect, it } from "vitest";
import {
  ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
  createRemoteCiIdleSnapshot,
  remoteCiActiveRequestKey,
} from "../features/monitoring/domain/remoteCiMonitorPolicy";
import type { WorkspaceSummary } from "../types";
import type { MonitorWorkspace } from "../features/monitoring/domain/workspaceInput";

function workspaceWithActiveRequests(activeRequests: unknown[]): WorkspaceSummary {
  return {
    root: "/workspace",
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/workspace/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          {
            id: "T0692",
            slug: "remote-ci-indicator-cadence-tooltip",
            path: "/workspace/epics/E0007-repohub-gui/T0692-remote-ci-indicator-cadence-tooltip",
            hasChecklist: true,
            statusText: "🟡 In progress",
            progressText: "40%",
            progressPercent: 40,
            lock: null,
            kanban: {
              schemaVersion: 1,
              modeType: "Dispatcher-managed",
              autonomyLevel: "A3",
              ownerSession: null,
              lastUpdated: null,
              allowedActions: [],
              forbiddenActions: [],
              timeBudget: null,
              stopConditions: [],
              lanePersona: null,
              hitlGates: null,
              currentLane: "Coding",
              substate: "Running",
              returnCount: null,
              targetReturnLane: null,
              repositories: [],
              guardrails: [],
              handoffNextAction: null,
              handoffResumePrompt: null,
              handoffEvidence: null,
              transitions: [],
              pushback: null,
              scheduler: null,
              warnings: [],
              historicalExecutionEvidence: [],
              remoteCi: {
                activeRequests: activeRequests as never,
                runHistory: [],
              },
            },
          },
        ],
      },
    ],
    repos: [],
  };
}

const activeRequest = {
  requestId: "req-1",
  epicId: "E0007",
  epicPath: "/workspace/epics/E0007-repohub-gui",
  taskId: "T0692",
  taskPath: "/workspace/epics/E0007-repohub-gui/T0692-remote-ci-indicator-cadence-tooltip",
  repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
  kind: "feature",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: "ci" },
  requiredChecks: [],
  targetBranch: "main",
  targetRef: "e0007-t0692-remote-ci-indicator-cadence-tooltip",
  requiredSha: "abc123",
  pullRequest: null,
  registeredAt: "2026-07-23T11:00:00Z",
  state: "pending",
  lastObservation: null,
};

describe("remote CI monitor policy", () => {
  it("uses a one-minute active observation cadence", () => {
    expect(ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS).toBe(60_000);
  });

  it("detects active task-linked remote CI requests from workspace metadata", () => {
    const workspace = workspaceWithActiveRequests([activeRequest]);

    expect(remoteCiActiveRequestKey(workspace).length).toBeGreaterThan(0);
    expect(remoteCiActiveRequestKey(workspace)).toBe("active");
  });

  it("keeps one cadence across provider updates and request replacement", () => {
    const original = remoteCiActiveRequestKey(workspaceWithActiveRequests([activeRequest]));
    for (const state of ["failed", "unavailable", "pending"]) {
      expect(
        remoteCiActiveRequestKey(
          workspaceWithActiveRequests([
            { ...activeRequest, state, requestId: "replacement", requiredSha: "new-head" },
          ]),
        ),
      ).toBe(original);
    }
  });

  it("retains observation after success retirement through native continuation, not terminal history", () => {
    const workspace: MonitorWorkspace = workspaceWithActiveRequests([]);
    const task = workspace.epics[0].tasks[0];
    const metadata = task.kanban!;
    metadata.remoteCi!.runHistory = [{ runId: 42 }];
    metadata.scheduler = { runId: "original-run", runState: "failed" };
    metadata.substate = "CI failed";
    expect(remoteCiActiveRequestKey(workspace)).toBe("active");
    metadata.scheduler.runState = "running";
    metadata.substate = "Running";
    expect(remoteCiActiveRequestKey(workspace)).toBe("active");
    for (const status of ["✅ Done", "❌ Cancelled", "🟡 Not started", null]) {
      task.statusText = status;
      expect(remoteCiActiveRequestKey(workspace)).toBe("");
    }
    task.statusText = "🟡 In progress";
    metadata.scheduler.runState = "failed";
    metadata.substate = "Validation failed";
    expect(remoteCiActiveRequestKey(workspace)).toBe("");
    metadata.scheduler = null;
    expect(remoteCiActiveRequestKey(workspace)).toBe("");
  });

  it("idles when workspace metadata has no active remote CI requests", () => {
    const workspace = workspaceWithActiveRequests([]);
    const idle = createRemoteCiIdleSnapshot(workspace.root, "2026-07-23T11:01:00Z");

    expect(remoteCiActiveRequestKey(workspace)).toBe("");
    expect(idle).toMatchObject({
      checkedAt: "2026-07-23T11:01:00Z",
      state: "passed",
      active: 0,
      failed: 0,
      unavailable: 0,
      raw: null,
    });
  });
});
