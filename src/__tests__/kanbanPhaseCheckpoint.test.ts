import { describe, expect, it } from "vitest";
import { buildKanbanSchedulerFiles } from "../features/kanban/model/kanbanMetadataWriter";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";
import {
  phaseDiagnostic,
  localValidationSummary,
} from "../features/kanban/model/kanbanPhasePolicy";
import type { BuildKanbanSchedulerFilesInput } from "../features/kanban/domain/schedulerTypes";
import { makeEpicSummary, makeTaskSummary } from "./factories";

const request: BuildKanbanSchedulerFilesInput["request"] = {
  runState: "running",
  runId: "run-1",
  attempt: 1,
  controller: "test",
  nextAction: "Continue work",
  resumePrompt: "Resume work",
  traceSummary: "Heartbeat",
  evidence: "Generic running bookkeeping",
};
function build(
  existingKanbanContent: string | null,
  override: Partial<typeof request> = {},
  intent?: "resume",
) {
  return buildKanbanSchedulerFiles({
    intent,
    task: makeTaskSummary(),
    existingKanbanContent,
    existingTraceContent: "# Trace\n",
    timestamp: "2026-09-27T10:00:00Z",
    request: { ...request, ...override },
  });
}

describe("explicit phase writer/board contract", () => {
  it("durable projection consumes the helper result, never RPC/generation predicates", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.schemaVersion = 3;
    metadata.phaseDeclaredAt = null;
    metadata.substate = "Working";
    metadata.localValidation = {
      version: 2,
      legacyFailure: null,
      requirements: [],
      observations: [],
    };
    metadata.localEvidenceAssessment = {
      version: 1,
      blocked: false,
      summary: "Local evidence: final passed; smoke passed (worker-report). Applicable.",
      purposes: [],
      reasons: [],
    };
    metadata.scheduler!.piSession = "replacement-rpc";
    expect(localValidationSummary(metadata)).toBe(metadata.localEvidenceAssessment.summary);
    const wire = parseKanbanJsonContent(JSON.stringify(metadata))!;
    expect(wire.localEvidenceAssessment).toEqual(metadata.localEvidenceAssessment);
    const saved = build(JSON.stringify(metadata)).kanbanContent;
    expect(saved).not.toContain("localEvidenceAssessment");
    const noHelper = parseKanbanJsonContent(saved)!;
    expect(localValidationSummary(noHelper)).toContain("assessment unavailable");
    metadata.localEvidenceAssessment.blocked = true;
    metadata.localEvidenceAssessment.summary =
      "Local evidence: smoke failed; independent final passed.";
    expect(localValidationSummary(metadata)).toContain("independent final passed");
  });

  it("completed historical evidence is displayed without live-session eligibility", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.schemaVersion = 2;
    delete metadata.phaseDeclaredAt;
    metadata.localValidation = {
      version: 1,
      legacyFailure: null,
      requirements: [
        { id: "final", kind: "final-validation", repository: "fixture", argv: ["true"] },
      ],
      observations: [
        {
          requestId: "a".repeat(64),
          requirementId: "final",
          taskPath: "/historical/task",
          runId: "old-run",
          rpcSessionId: "old-rpc",
          sessionPath: "/removed/session",
          worktree: "/removed/source",
          revision: "b".repeat(40),
          logPath: "/removed/log",
          observedAt: "2026-10-01T01:00:00Z",
          failureGeneration: 0,
          outcome: "passed",
          provenance: "worker-report",
          supersedesLegacy: null,
        },
      ],
    };
    metadata.scheduler!.piSession = "not-the-original-session";
    const before = JSON.stringify(metadata.localValidation);
    const summary = localValidationSummary(metadata, true)!;
    expect(summary).toContain("Historical local evidence");
    expect(summary).toContain("passed (worker-report)");
    expect(summary).toContain("not reassessed");
    expect(summary).not.toContain("revalidation required");
    expect(summary).not.toContain("Delivery blocked");
    expect(JSON.stringify(metadata.localValidation)).toBe(before);
    expect(localValidationSummary(metadata)).toContain("revalidation required"); // Transitional active profile only.
    expect(
      parseKanbanJsonContent(
        JSON.stringify({
          ...metadata,
          localValidation: { ...metadata.localValidation, version: "1" },
        }),
      ),
    ).toBeNull();
  });

  it("journal2 codecs preserve sequence/log/provenance and reject invalid ordering", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.schemaVersion = 3;
    metadata.phaseDeclaredAt = null;
    metadata.substate = "Working";
    metadata.localValidation = {
      version: 2,
      legacyFailure: null,
      requirements: [
        { id: "final", kind: "final-validation", repository: "fixture", argv: ["true"] },
      ],
      observations: [
        {
          requestId: "a".repeat(64),
          executionId: "a".repeat(64),
          requirementId: "final",
          taskPath: "/fixture/task",
          runId: "old-run",
          rpcSessionId: "old-rpc",
          sessionPath: "/old-session",
          worktree: "/fixture/repo",
          revision: "b".repeat(40),
          logPath: "/fixture/log",
          logDigest: "c".repeat(64),
          sequence: 1,
          environment: {},
          observedAt: "2026-10-01T01:00:00Z",
          failureGeneration: 0,
          outcome: "passed",
          provenance: "helper-execution",
          supersedesLegacy: null,
        },
      ],
    };
    const parsed = parseKanbanJsonContent(build(JSON.stringify(metadata)).kanbanContent)!;
    expect(parsed.localValidation).toEqual(metadata.localValidation);
    metadata.localValidation.observations[0]!.sequence = 3;
    expect(parseKanbanJsonContent(JSON.stringify(metadata))).toBeNull();
    metadata.localValidation.observations[0]!.sequence = 1;
    metadata.schemaVersion = 2;
    delete metadata.phaseDeclaredAt;
    expect(parseKanbanJsonContent(JSON.stringify(metadata))).toBeNull();
  });
  it.each(["running", "failed", "blocked", "needs-operator", "succeeded"] as const)(
    "v3 worker %s preserves declared QA, condition and freshness",
    (runState) => {
      const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
      metadata.schemaVersion = 3;
      metadata.phaseDeclaredAt = "2026-09-27T09:00:00Z";
      metadata.localValidation = {
        version: 1,
        legacyFailure: null,
        requirements: [],
        observations: [],
      };
      metadata.currentLane = "QA";
      metadata.substate = "Blocked";
      metadata.scheduler!.started = "2026-09-27T08:00:00Z";
      metadata.modeType = "Retained mode";
      metadata.autonomyLevel = "A1";
      metadata.ownerSession = "retained-owner";
      metadata.allowedActions = ["Inspect"];
      metadata.forbiddenActions = ["No merge"];
      metadata.stopConditions = ["Operator gate"];
      metadata.hitlGates = { qaManualSmoke: true, reviewPr: true, deployRelease: true };
      metadata.handoffNextAction = "Repair current failed check";
      metadata.handoffEvidence = "Real failure remains unresolved";
      const next = parseKanbanJsonContent(
        build(JSON.stringify(metadata), {
          runState,
          evidence: "PR: N/A — fixture only",
          hitlGates: {
            qaManualSmoke: false,
            reviewPr: false,
            deployRelease: false,
          },
        }).kanbanContent,
      )!;
      expect(next.currentLane).toBe("QA");
      expect(next.substate).toBe("Blocked");
      expect(next.phaseDeclaredAt).toBe(metadata.phaseDeclaredAt);
      expect(next.transitions).toEqual(metadata.transitions);
      expect(next.scheduler?.started).toBe(metadata.scheduler?.started);
      expect(next.localValidation).toEqual(metadata.localValidation);
      for (const field of [
        "modeType",
        "autonomyLevel",
        "ownerSession",
        "allowedActions",
        "forbiddenActions",
        "stopConditions",
        "hitlGates",
        "handoffNextAction",
        "handoffResumePrompt",
        "handoffEvidence",
      ] as const) {
        expect(next[field]).toEqual(metadata[field]);
      }
      expect(phaseDiagnostic(next)).toBeNull();
      expect(localValidationSummary(next)).toContain("Connection is shown separately");
      expect(localValidationSummary(next)).not.toContain("execution is separately stopped");
      const [card] = deriveKanbanCards([
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              statusText: "🟡 In progress",
              progressPercent: 100,
              kanban: next,
            }),
          ],
        }),
      ]);
      expect(card?.laneId).toBe("qa");
    },
  );

  it("v3 Resume preserves condition; Start initializes the phase once", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.schemaVersion = 3;
    metadata.phaseDeclaredAt = null;
    metadata.localValidation = {
      version: 1,
      legacyFailure: null,
      requirements: [],
      observations: [],
    };
    metadata.currentLane = "Intake";
    metadata.substate = "Ready";
    const started = parseKanbanJsonContent(
      build(JSON.stringify(metadata), {
        implementationStartedAt: "2026-09-27T10:00:00Z",
      }).kanbanContent,
    )!;
    expect(started.phaseDeclaredAt).toBe("2026-09-27T10:00:00Z");
    expect(started.currentLane).toBe("Coding");
    expect(started.substate).toBe("Working");
    started.currentLane = "Review/PR";
    started.substate = "Needs operator";
    const resumed = parseKanbanJsonContent(
      build(JSON.stringify(started), {}, "resume").kanbanContent,
    )!;
    expect(resumed.currentLane).toBe("Review/PR");
    expect(resumed.substate).toBe("Needs operator");
    expect(resumed.phaseDeclaredAt).toBe(started.phaseDeclaredAt);
    const emptyResume = parseKanbanJsonContent(
      build(
        JSON.stringify(metadata),
        {
          implementationStartedAt: "2026-09-27T10:00:00Z",
        },
        "resume",
      ).kanbanContent,
    )!;
    expect(emptyResume.currentLane).toBe("Intake");
    expect(emptyResume.phaseDeclaredAt).toBeNull();
    expect(emptyResume.transitions).toEqual(metadata.transitions);
  });

  it("preserves v2 failed observations through running writes and distinguishes repair from delivery", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.schemaVersion = 2;
    delete metadata.phaseDeclaredAt;
    metadata.scheduler!.piSession = "rpc-1 cockpit:1";
    metadata.scheduler!.piSessionPath = "/fixture/session";
    metadata.localValidation = {
      version: 1,
      legacyFailure: null,
      requirements: [
        { id: "final", kind: "final-validation", repository: "fixture", argv: ["sh", "check.sh"] },
      ],
      observations: [
        {
          requestId: "a".repeat(64),
          requirementId: "final",
          taskPath: metadata.scheduler!.taskPath!,
          runId: "run-1",
          rpcSessionId: "rpc-1",
          sessionPath: "/fixture/session",
          worktree: "/fixture/repo",
          revision: "b".repeat(40),
          logPath: "/fixture/log",
          observedAt: "2026-09-29T10:00:00Z",
          failureGeneration: 1,
          outcome: "failed",
          provenance: "native-execution",
          supersedesLegacy: null,
        },
      ],
      exceptions: [
        {
          version: 1,
          id: "exception-1",
          kind: "operator-approved-final-validation-exception",
          repository: "fixture",
          requirementId: "final",
          revision: "b".repeat(40),
          reason: "deterministic-validation-environment-failure",
          failedObservation: "a".repeat(64),
          operatorApproval: {
            source: "operator-message",
            summary: "operator explicitly approved no further full local CI rerun",
            recordedAt: "2026-09-29T10:05:00Z",
          },
          supportingEvidence: [
            { kind: "focused-repeat", path: "tmp/repeat.log", summary: "focused repeated checks" },
            {
              kind: "tool-selection-proof",
              path: "tmp/tools.log",
              summary: "managed tooling passed",
            },
          ],
          allowedScopes: ["publication", "merge-close"],
        },
      ],
    };
    const next = parseKanbanJsonContent(
      build(JSON.stringify(metadata), { piSession: "rpc-1 cockpit:1" }).kanbanContent,
    )!;
    expect(next.schemaVersion).toBe(2);
    expect(next.localValidation).toEqual(metadata.localValidation);
    expect(phaseDiagnostic(next)).toBeNull();
    expect(localValidationSummary(next)).toContain(
      "final: operator-approved exception (not passed)",
    );
    expect(localValidationSummary(next)).toContain("Same worker remains active");
    expect(localValidationSummary(next)).toContain("Delivery blocked");
    next.localValidation!.observations.push({
      ...next.localValidation!.observations[0]!,
      outcome: "passed",
      provenance: "worker-report",
    });
    expect(localValidationSummary(next)).not.toContain("final: failed");
    expect(localValidationSummary(next)).toContain("smoke not recorded");
    expect(localValidationSummary(next)).toContain("final: passed (worker-report)");
    next.scheduler!.piSession = "rpc-2 cockpit:2";
    expect(localValidationSummary(next)).toContain(
      "different worker ownership; revalidation required",
    );
    expect(localValidationSummary(next)).not.toContain("final: passed");
    expect(next.localValidation!.observations[0]!.outcome).toBe("failed");
    next.currentLane = "Review/PR";
    next.substate = "Done evidence pending";
    next.scheduler!.runState = "succeeded";
    expect(phaseDiagnostic(next)).toContain("local check evidence");
  });

  it("refuses incompatible version/evidence combinations rather than dropping observations", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    expect(parseKanbanJsonContent(JSON.stringify({ ...metadata, schemaVersion: 2 }))).toBeNull();
    expect(parseKanbanJsonContent(JSON.stringify({ ...metadata, localValidation: {} }))).toBeNull();
    expect(
      parseKanbanJsonContent(JSON.stringify({ ...metadata, phaseDeclaredAt: undefined })),
    ).toBeNull();
  });
  it.each([
    ["QA", "Working", "qa"],
    ["Review/PR", "Working", "review-pr"],
    ["Review/PR", "Needs operator", "review-pr"],
    ["Review/PR", "Blocked", "review-pr"],
    ["Integrate", "Working", "integrate"],
  ] as const)("preserves %s / %s across generic same-run writes", (lane, substate, boardLane) => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = lane;
    metadata.substate = substate;
    metadata.hitlGates = { qaManualSmoke: true, reviewPr: true, deployRelease: false };
    metadata.scheduler!.started = "2026-09-27T09:00:00Z";
    metadata.planningSessionCostUsd = 4;
    const next = parseKanbanJsonContent(build(JSON.stringify(metadata)).kanbanContent)!;
    expect(next.currentLane).toBe(lane);
    expect(next.substate).toBe(substate);
    expect(next.scheduler?.started).toBe(metadata.scheduler?.started);
    expect(next.hitlGates).toEqual(metadata.hitlGates);
    expect(next.transitions).toEqual(metadata.transitions);
    expect(next.planningSessionCostUsd).toBe(4);
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            statusText: "🟡 In progress",
            progressPercent: 100,
            kanban: next,
          }),
        ],
      }),
    ]);
    expect(card?.laneId).toBe(boardLane);
  });

  it.each(
    (["Coding", "QA", "Review/PR", "Integrate"] as const).flatMap((lane) =>
      (
        [
          "running",
          "stopping",
          "pausing",
          "needs-operator",
          "failed",
          "blocked",
          "timeout",
          "succeeded",
        ] as const
      ).map((runState) => ({ lane, runState })),
    ),
  )(
    "explicit Resume keeps $lane from $runState without completion or PR claims",
    ({ lane, runState }) => {
      const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
      metadata.currentLane = lane;
      metadata.substate = runState === "succeeded" ? "Blocked" : "Needs operator";
      metadata.scheduler!.runState = runState;
      metadata.scheduler!.stopRequested = true;
      metadata.scheduler!.pauseRequested = true;
      metadata.scheduler!.started = "2026-09-27T09:00:00Z";
      metadata.scheduler!.sessionCostUsd = 2;
      metadata.implementationStartedAt = "2026-09-27T09:00:00Z";
      metadata.planningSessionCostUsd = 4;
      metadata.successor = "epics/E0005-fixture/T0002-next";
      metadata.historicalExecutionEvidence = [
        { field: "lastOutcome", value: "failed", reason: "earlier validation" },
      ];
      metadata.pushback = {
        failedCheck: "Validation",
        observed: "failed",
        expected: "passed",
        repro: "run tests",
        evidence: "failure.log",
        returnCriteria: "Repair and validate",
      };
      metadata.repositories = [
        {
          name: "fixture",
          baseBranch: "main",
          featureBranch: "task",
          deployTarget: null,
          pullRequests: [
            {
              number: 1,
              url: "https://github.com/fixture/repo/pull/1",
              state: "OPEN",
              ci: "failed",
              taskLink: null,
            },
          ],
        },
      ];
      metadata.hitlGates = { qaManualSmoke: true, reviewPr: true, deployRelease: true };
      metadata.forbiddenActions = ["No manual deploy"];
      metadata.guardrails = [
        {
          label: "validation",
          checked: false,
          status: "failed",
          evidence: "retained failure",
          group: null,
          reason: null,
          command: null,
        },
      ];
      const next = parseKanbanJsonContent(
        build(
          JSON.stringify(metadata),
          {
            pauseRequested: false,
            stopRequested: false,
          },
          "resume",
        ).kanbanContent,
      )!;
      expect(next.currentLane).toBe(lane);
      expect(next.substate).toBe(metadata.substate);
      expect(next.phaseDeclaredAt).toBe(metadata.phaseDeclaredAt);
      expect(next.localValidation).toEqual(metadata.localValidation);
      expect(next.scheduler).toMatchObject({
        runState: "running",
        started: metadata.scheduler!.started,
        sessionCostUsd: 2,
        stopRequested: false,
        pauseRequested: false,
      });
      for (const field of [
        "hitlGates",
        "forbiddenActions",
        "guardrails",
        "repositories",
        "pushback",
        "successor",
        "transitions",
        "historicalExecutionEvidence",
        "implementationStartedAt",
        "planningSessionCostUsd",
      ] as const) {
        expect(next[field]).toEqual(metadata[field]);
      }
      expect(phaseDiagnostic(next)).toBeNull();
      const [card] = deriveKanbanCards([
        makeEpicSummary({
          tasks: [makeTaskSummary({ statusText: "🟡 In progress", kanban: next })],
        }),
      ]);
      expect(card?.laneId).toBe(
        { Coding: "coding", QA: "qa", "Review/PR": "review-pr", Integrate: "integrate" }[lane],
      );
    },
  );

  it.each(["Intake", "Done", "Cancelled"] as const)(
    "observation cannot rewrite %s into an execution phase",
    (lane) => {
      const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
      metadata.currentLane = lane;
      expect(
        parseKanbanJsonContent(build(JSON.stringify(metadata), {}, "resume").kanbanContent)!
          .currentLane,
      ).toBe(lane);
    },
  );

  it("Resume or mismatched worker observations cannot declare a new phase", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "QA";
    for (const override of [
      { runId: "other" },
      { implementationStartedAt: "2026-09-27T10:00:00Z" },
    ]) {
      expect(
        parseKanbanJsonContent(build(JSON.stringify(metadata), override, "resume").kanbanContent)!
          .currentLane,
      ).toBe("QA");
    }
  });

  it("generic settled bookkeeping cannot move an unfinished task to Done", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "Review/PR";
    metadata.substate = "Blocked";
    metadata.scheduler!.runState = "succeeded";
    expect(parseKanbanJsonContent(build(JSON.stringify(metadata)).kanbanContent)!.currentLane).toBe(
      "Review/PR",
    );
  });

  it("keeps new launch and failed settlement authority", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "QA";
    const launch = parseKanbanJsonContent(
      build(JSON.stringify(metadata), {
        runId: "run-2",
        implementationStartedAt: "2026-09-27T10:00:00Z",
      }).kanbanContent,
    )!;
    expect(launch.currentLane).toBe("Coding");
    const failure = parseKanbanJsonContent(
      build(JSON.stringify(metadata), {
        runState: "failed",
        evidence: "Validation failed",
      }).kanbanContent,
    )!;
    expect(failure.currentLane).toBe("QA");
    expect(failure.substate).toBe(metadata.substate);
    expect(failure.scheduler?.runState).toBe("failed");
  });

  it("failed physical worker preserves explicit QA and never turns rounded 100% into Done", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "QA";
    metadata.scheduler!.runState = "failed";
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            statusText: "🟡 In progress",
            progressPercent: 100,
            kanban: metadata,
          }),
        ],
      }),
    ]);
    expect(card?.laneId).toBe("qa");
    expect(card?.laneReason).toBe("kanban.json current lane: QA");
    expect(card?.overlays.qaFailed).toBe(true);
  });
});
