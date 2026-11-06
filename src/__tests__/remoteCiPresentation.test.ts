import { describe, expect, it } from "vitest";
import type { KanbanRemoteCiRequest, KanbanRemoteCiRunHistory } from "../shared/kanban";
import {
  remoteCiHistoryGroups,
  remoteCiRequestGroups,
  remoteCiHasRepairRun,
} from "../features/kanban/model/remoteCiPresentation";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { makeKanbanMetadata } from "./factories/index";

const request: KanbanRemoteCiRequest = {
  requestId: "legacy-1",
  epicId: "E0005",
  epicPath: "/ws/epics/E0005",
  taskId: "T1609",
  taskPath: "/ws/epics/E0005/T1609-fixture",
  repository: { label: "pivan", owner: "owner", name: "pivan" },
  kind: "base",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
  requiredChecks: ["Node"],
  targetBranch: "main",
  targetRef: "refs/heads/main",
  requiredSha: "abc123",
  pullRequest: null,
  registeredAt: "2026-11-05T08:00:00Z",
  state: "failed",
  lastObservation: {
    runId: 7,
    runUrl: "https://github.com/owner/pivan/actions/runs/7",
    branch: "main",
    headSha: "abc123",
    status: "completed",
    conclusion: "failure",
    observedAt: "2026-11-05T08:01:00Z",
    error: "failure sentinel",
    checks: [],
  },
};
const receipt: KanbanRemoteCiRunHistory = {
  runId: 7,
  attempt: 1,
  runUrl: request.lastObservation!.runUrl,
  repository: request.repository,
  workflow: request.workflow,
  branch: "main",
  headSha: "abc123",
  status: "completed",
  conclusion: "failure",
  observedAt: "2026-11-05T08:01:00Z",
  requestIds: ["legacy-1", "legacy-2"],
  epicId: "E0005",
  taskId: "T1609",
  checks: [],
};
const duplicate = {
  ...request,
  requestId: "legacy-2",
  requiredChecks: ["Node", "Harness"],
  repository: { ...request.repository, label: null },
};

describe("Remote CI conservative presentation", () => {
  it("offers inspection only with an original bound run, never a receipt-less historical alarm", () => {
    const valid = {
      ...request,
      requiredSha: "a".repeat(40),
      lastObservation: { ...request.lastObservation!, headSha: "a".repeat(40) },
    };
    expect(remoteCiHasRepairRun(valid)).toBe(true);
    for (const invalid of [
      { ...valid, lastObservation: null },
      { ...valid, state: "unavailable" as const },
      { ...valid, lastObservation: { ...valid.lastObservation, runId: null } },
      {
        ...valid,
        lastObservation: {
          ...valid.lastObservation,
          runUrl: "https://github.com/other/repo/actions/runs/7",
        },
      },
    ]) {
      expect(remoteCiHasRepairRun(invalid)).toBe(false);
    }
  });
  it("groups proven equivalent obligations and retains original IDs, scopes and adverse receipts", () => {
    const remote = {
      activeRequests: [request, duplicate],
      runHistory: [receipt, { ...receipt, requestIds: ["legacy-2"] }],
    };
    const before = JSON.stringify(remote);
    expect(remoteCiRequestGroups(remote)).toEqual([[request, duplicate]]);
    expect(remoteCiHistoryGroups(remote.runHistory)).toHaveLength(1);
    expect(JSON.stringify(remote)).toBe(before);
  });
  it.each([
    { taskPath: "/other" },
    { kind: "feature" as const },
    { requiredSha: "other" },
    { state: "unavailable" as const },
    { workflow: { ...request.workflow, path: ".github/workflows/other.yaml" } },
    { lastObservation: { ...request.lastObservation!, error: "independent monitor error" } },
    { repository: { ...request.repository, owner: "other" } },
  ])("keeps distinct scope, controls, run or error visible: %o", (delta) => {
    expect(
      remoteCiRequestGroups({
        activeRequests: [request, { ...duplicate, ...delta }],
        runHistory: [receipt],
      }),
    ).toHaveLength(2);
  });
  it.each([null, 2])("does not merge distinct or unknown attempt %s", (attempt) => {
    const history = [
      { ...receipt, requestIds: ["legacy-1"] },
      { ...receipt, attempt, requestIds: ["legacy-2"] },
    ];
    expect(
      remoteCiRequestGroups({ activeRequests: [request, duplicate], runHistory: history }),
    ).toHaveLength(2);
    expect(remoteCiHistoryGroups(history)).toHaveLength(2);
  });
  it("groups additive inventories only for the same pinned coverage scope", () => {
    const a = {
      ...receipt,
      coverage: {
        version: 1 as const,
        requiredSha: "abc123",
        createdAt: "2026-11-05T08:00:00Z",
        requiredChecks: ["Node"],
      },
    };
    const b = {
      ...a,
      requestIds: ["legacy-2"],
      coverage: { ...a.coverage, requiredChecks: ["Node", "Harness"] },
    };
    expect(remoteCiHistoryGroups([a, b])).toHaveLength(1);
    expect(
      remoteCiHistoryGroups([a, { ...b, coverage: { ...b.coverage, requiredSha: "other" } }]),
    ).toHaveLength(2);
    expect(remoteCiHistoryGroups([a, receipt])).toHaveLength(2);
  });
  it("keeps ambiguous same-run attempt associations and unrelated failure sentinels", () => {
    const history = [receipt, { ...receipt, attempt: 2, requestIds: ["legacy-2"] }];
    expect(
      remoteCiRequestGroups({ activeRequests: [request, duplicate], runHistory: history }),
    ).toHaveLength(2);
    expect(
      remoteCiHistoryGroups([receipt, { ...receipt, runId: 9, mergeError: "unrelated failure" }]),
    ).toHaveLength(2);
  });
  it("round-trips original hash inputs and rejects scope shrink, conflicting workflow and null identity", () => {
    const enriched = {
      ...request,
      requiredChecks: ["Harness", "Node"],
      enrollmentIdentity: {
        version: 1 as const,
        repository: request.repository,
        workflow: request.workflow,
        requiredChecks: request.requiredChecks,
      },
    };
    const retired = { ...receipt, enrollmentIdentity: enriched.enrollmentIdentity };
    const metadata = makeKanbanMetadata({
      remoteCi: { activeRequests: [enriched], runHistory: [retired] },
    });
    expect(
      parseKanbanJsonContent(stringifyKanbanMetadata(metadata))?.remoteCi?.runHistory[0],
    ).toEqual(retired);
    expect(remoteCiHistoryGroups([receipt, retired])).toHaveLength(1);
    expect(
      parseKanbanJsonContent(
        JSON.stringify({
          ...metadata,
          remoteCi: { activeRequests: [], runHistory: [{ ...retired, enrollmentIdentity: null }] },
        }),
      ),
    ).toBeNull();
    expect(
      parseKanbanJsonContent(stringifyKanbanMetadata(metadata))?.remoteCi?.activeRequests[0],
    ).toEqual(enriched);
    for (const delta of [
      { requiredChecks: [] },
      { kind: "feature" },
      { enrollmentIdentity: null },
      { workflow: { ...request.workflow, path: "other" } },
    ]) {
      const bad = {
        ...metadata,
        remoteCi: { activeRequests: [{ ...enriched, ...delta }], runHistory: [receipt] },
      };
      expect(parseKanbanJsonContent(JSON.stringify(bad))).toBeNull();
    }
  });
});
