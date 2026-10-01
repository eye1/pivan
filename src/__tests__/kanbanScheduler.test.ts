import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TaskSummary } from "../types";
import type { KanbanMetadata } from "../shared/kanban";
import {
  assertKanbanFinalizationState,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  deriveKanbanSessionTraceability,
  formatSchedulerSessionCost,
  normalizeKanbanStartHitlGates,
} from "../features/kanban/model/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban/index";
import {
  updateKanbanPlanningSessionCostContent,
  updateKanbanSchedulerSessionCostContent,
} from "../features/kanban/model/kanbanMetadataWriter";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    autonomyLevel: "A2",
    ownerSession: "agent",
    lastUpdated: "2026-06-05T10:00:00Z",
    allowedActions: ["read task artifacts", "update task handoff"],
    forbiddenActions: ["merge", "deploy"],
    timeBudget: "30 min",
    stopConditions: ["guardrail fails"],
    lanePersona: "dispatcher implementer",
    handoffNextAction: "Start dispatcher.",
    handoffResumePrompt: "Resume dispatcher.",
    handoffEvidence: "trace.md",
    ...overrides,
  });
}

function scheduler(
  overrides: Partial<NonNullable<KanbanMetadata["scheduler"]>> = {},
): NonNullable<KanbanMetadata["scheduler"]> {
  return {
    runState: "running",
    runId: "workflow-1",
    attempt: 1,
    controller: "gui-kanban-dispatcher",
    taskPath: "/ws/epics/E0007/T0148",
    version: null,
    piSession: "rpc-1",
    piSessionName: null,
    piSessionPath: null,
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
    ...overrides,
  };
}

function task(overrides: Partial<TaskSummary> = {}) {
  return makeTaskSummary({
    id: "T0148",
    slug: "pi-rpc-scheduler-poc",
    statusText: "🟡 In progress",
    kanban: metadata(),
    ...overrides,
  });
}

describe("kanbanScheduler", () => {
  it("allows one explicit Dispatcher-managed A1/A2 non-operator lane card", () => {
    expect(deriveSingleCardDispatcherEligibility(task())).toEqual({ eligible: true, reasons: [] });
  });

  it("formats dispatcher session cost for shared Details", () => {
    expect(formatSchedulerSessionCost(null)).toBe("not recorded");
    expect(formatSchedulerSessionCost(0)).toBe("$0.00");
    expect(formatSchedulerSessionCost(0.004321)).toBe("$0.004321");
    expect(formatSchedulerSessionCost(2.5)).toBe("$2.50");
  });

  it("updates guided Create planning cost in canonical kanban.json", () => {
    const existing = JSON.stringify(
      metadata({
        currentLane: "Review/PR",
        substate: "Needs operator",
        scheduler: scheduler({
          sessionCostUsd: 0.045678,
        }),
      }),
    );

    const updated = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: existing,
      cost: 0.0123456,
      timestamp: "2026-08-13T15:20:00Z",
    });
    const parsed = JSON.parse(updated ?? "{}") as KanbanMetadata;

    expect(parsed.planningSessionCostUsd).toBe(0.012346);
    expect(parsed.currentLane).toBe("Review/PR");
    expect(parsed.substate).toBe("Needs operator");
    expect(parsed.scheduler?.sessionCostUsd).toBe(0.045678);
    expect(parsed.lastUpdated).toBe("2026-08-13T15:20:00Z");
    expect(updated).not.toContain("Kanban dispatcher workflow");
    expect(
      updateKanbanPlanningSessionCostContent({
        existingKanbanContent: updated,
        cost: Number.NaN,
        timestamp: "2026-08-13T15:21:00Z",
      }),
    ).toBe(updated);
  });

  it("initializes missing kanban.json for guided Create planning cost in Intake", () => {
    const created = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: null,
      cost: 0,
      timestamp: "2026-08-13T15:22:00Z",
    });
    const parsed = JSON.parse(created ?? "{}") as KanbanMetadata;

    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.localValidation?.version).toBe(2);
    expect(parsed.phaseDeclaredAt).toBeNull();
    expect(parsed.currentLane).toBe("Intake");
    expect(parsed.substate).toBe("Ready");
    expect(parsed.modeType).toBe("Dispatcher-managed");
    expect(parsed.autonomyLevel).toBe("A3");
    expect(parsed.hitlGates).toEqual({
      qaManualSmoke: false,
      reviewPr: false,
      deployRelease: false,
    });
    expect(parsed.scheduler).toBeNull();
    expect(parsed.repositories).toEqual([]);
    expect(parsed.transitions).toEqual([]);
    expect(parsed.planningSessionCostUsd).toBe(0);
    expect(
      deriveSingleCardDispatcherEligibility(
        task({
          statusText: "🟡 Not started",
          taskCreationState: "finalized",
          kanban: parsed,
        }),
      ),
    ).toEqual({ eligible: true, reasons: [] });
  });

  it("repairs legacy planning-cost-only Intake metadata during guided Create planning cost refresh", () => {
    const legacy = JSON.stringify({
      schemaVersion: 1,
      modeType: null,
      autonomyLevel: null,
      ownerSession: null,
      lastUpdated: "2026-08-13T15:21:00Z",
      allowedActions: [],
      forbiddenActions: [],
      timeBudget: null,
      stopConditions: [],
      lanePersona: null,
      hitlGates: null,
      currentLane: "Intake",
      substate: "Ready",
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
      planningSessionCostUsd: 1.207881,
    });

    const updated = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: legacy,
      cost: 0.5,
      timestamp: "2026-08-13T15:22:00Z",
    });
    const parsed = JSON.parse(updated ?? "{}") as KanbanMetadata;

    expect(parsed.modeType).toBe("Dispatcher-managed");
    expect(parsed.autonomyLevel).toBe("A3");
    expect(parsed.hitlGates).toEqual({
      qaManualSmoke: false,
      reviewPr: false,
      deployRelease: false,
    });
    expect(parsed.currentLane).toBe("Intake");
    expect(parsed.substate).toBe("Ready");
    expect(parsed.scheduler).toBeNull();
    expect(parsed.planningSessionCostUsd).toBe(0.5);
  });

  it("updates dispatcher scheduler cost in canonical kanban.json", () => {
    const existing = JSON.stringify(
      metadata({
        scheduler: scheduler({
          runId: "workflow-1",
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          executionModel: "openai/gpt-5 (App Settings default)",
          lastOutcome: "Pi RPC session started",
        }),
      }),
    );

    const updated = updateKanbanSchedulerSessionCostContent({
      existingKanbanContent: existing,
      cost: 0.0123,
      runId: "workflow-1",
      rpcSessionId: "kanban-task-workflow-1",
    });

    expect((JSON.parse(updated) as KanbanMetadata).scheduler?.sessionCostUsd).toBe(0.0123);
    expect(updated).not.toContain("Kanban dispatcher workflow");
    expect(
      updateKanbanSchedulerSessionCostContent({
        existingKanbanContent: updated,
        cost: 0.0123,
        runId: "workflow-1",
        rpcSessionId: "kanban-task-workflow-1",
      }),
    ).toBe(updated);
    expect(
      updateKanbanSchedulerSessionCostContent({
        existingKanbanContent: existing,
        cost: 0.5,
        runId: "workflow-other",
        rpcSessionId: "kanban-task-workflow-1",
      }),
    ).toBe(existing);
  });

  it("blocks unfinalized task-creation stubs from dispatcher Start", () => {
    const blocked = deriveSingleCardDispatcherEligibility(task({ taskCreationState: "creating" }));

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("Task creation is not finalized");
  });

  it("blocks proposed tasks from dispatcher Start with an approval diagnostic", () => {
    const blocked = deriveSingleCardDispatcherEligibility(
      task({ statusText: "🔵 Proposed", taskCreationState: "creating" }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("proposal is awaiting operator approval");
    expect(blocked.reasons.join(" ")).not.toContain("Task creation is not finalized");
  });

  it("blocks done tasks, A0 cards, active runs, and failed guardrails", () => {
    const blocked = deriveSingleCardDispatcherEligibility(
      task({
        statusText: "✅ Done",
        kanban: metadata({
          autonomyLevel: "A0",
          currentLane: "Integrate",
          guardrails: [
            {
              label: "Smoke",
              checked: false,
              status: "failed",
              group: null,
              evidence: null,
              reason: null,
              command: null,
            },
          ],
          scheduler: scheduler(),
        }),
      }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("not dispatchable");
    expect(blocked.reasons.join(" ")).toContain("operator-only");
    expect(blocked.reasons.join(" ")).toContain("A1 or higher");
    expect(blocked.reasons.join(" ")).toContain("failed or needs-operator guardrail");
    expect(blocked.reasons.join(" ")).toContain("already active");
  });

  it("blocks monitor-mode cards until Start workflow initializes Dispatcher-managed mode", () => {
    const blocked = deriveSingleCardDispatcherEligibility(
      task({ kanban: metadata({ modeType: "Monitor" }) }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("Workflow mode must be Dispatcher-managed");
  });

  it("trips a circuit breaker after repeated failed/no-progress attempts", () => {
    const blocked = deriveSingleCardDispatcherEligibility(
      task({
        kanban: metadata({
          scheduler: scheduler({
            runState: "failed",
            attempt: 3,
            stopReason: "no progress",
            lastOutcome: "no progress",
          }),
        }),
      }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("Circuit breaker");
  });

  it("pins asynchronous remote-CI no-wait guidance in bundled task workflow guidance", () => {
    const scaffoldSkill = readFileSync(
      "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md",
      "utf8",
    );

    expect(scaffoldSkill).toContain("Do not wait, sleep, watch, or repeatedly poll");
    expect(scaffoldSkill).toContain(
      "registered task-linked remote CI is Pivan asynchronous hygiene",
    );
    expect(scaffoldSkill).toContain("known failed required CI/guardrails");
    expect(scaffoldSkill).toContain("unregistered pending evidence");
    expect(scaffoldSkill).toContain("Hard stops remain:");
    expect(scaffoldSkill).toContain("open PRs without runner ownership");
  });

  it("normalizes old two-field HITL metadata to deploy/release false", () => {
    expect(normalizeKanbanStartHitlGates({ qaManualSmoke: true, reviewPr: false })).toEqual({
      qaManualSmoke: true,
      reviewPr: false,
      deployRelease: false,
    });
  });

  it("writes parser-compatible Scheduler, Handoff, HITL Gates, and trace checkpoints", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(
        metadata({
          handoffNextAction: "Old",
          substate: "Working",
          schemaVersion: 3,
          phaseDeclaredAt: null,
          localValidation: { version: 2, legacyFailure: null, requirements: [], observations: [] },
        }),
      ),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 10:15",
      request: {
        runState: "running",
        runId: "workflow-20260605-101500",
        attempt: 1,
        controller: "gui-kanban-dispatcher",
        piSession: "rpc-1 cockpit:7",
        executionModel: "openai/gpt-5 (explicit Start override)",
        lastOutcome: "Pi RPC session started",
        implementationStartedAt: "2026-06-05T10:15:00Z",
        nextAction: "Observe run.",
        resumePrompt: "Resume run.",
        evidence: "cockpit 7",
        traceSummary: "Dispatcher started.",
        hitlGates: { qaManualSmoke: true, reviewPr: false, deployRelease: false },
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.schemaVersion).toBe(3);
    expect(kanban.modeType).toBe("Dispatcher-managed");
    expect(kanban.scheduler).toMatchObject({
      runState: "running",
      runId: "workflow-20260605-101500",
      controller: "gui-kanban-dispatcher",
      piSession: "rpc-1 cockpit:7",
      executionModel: "openai/gpt-5 (explicit Start override)",
    });
    expect(kanban.repositories).toEqual(metadata().repositories);
    expect(kanban.hitlGates).toEqual({
      qaManualSmoke: true,
      reviewPr: false,
      deployRelease: false,
    });
    expect(kanban.currentLane).toBe("Coding");
    expect(kanban.substate).toBe("Working");
    expect(kanban.handoffNextAction).toBe("Observe run.");
    expect(built.traceContent).toContain("### 2026-06-05 10:15 — Kanban dispatcher workflow");
    expect(built.traceContent).toContain(
      "Dispatcher started. Execution model: openai/gpt-5 (explicit Start override).",
    );
  });

  it("writes structured pushback for needs-operator outcomes", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 10:30",
      request: {
        runState: "needs-operator",
        runId: "workflow-20260605-101500",
        attempt: 1,
        controller: "gui-kanban-dispatcher",
        lastOutcome: "Worker requested merge approval.",
        nextAction: "Operator review required.",
        resumePrompt: "Resume after operator decision.",
        evidence: "Pi session rpc-1",
        traceSummary: "Dispatcher needs operator.",
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.pushback?.failedCheck).toBe("Dispatcher workflow outcome");
    expect(kanban.pushback?.observed).toBe("Worker requested merge approval.");
    expect(kanban.currentLane).toBe(metadata().currentLane);
    expect(kanban.substate).toBe(metadata().substate);
    expect(kanban.scheduler?.runState).toBe("needs-operator");
    expect(kanban.pushback?.returnCriteria).toContain("underlying gate");
    expect(kanban.pushback?.returnCriteria).toContain("operator continuation remain native");
    expect(kanban.pushback?.returnCriteria).toContain("Never start a duplicate worker");
  });

  it("a physical success with open-PR narrative cannot change phase or grant Done", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:00",
      request: {
        runState: "succeeded",
        runId: "workflow-20260605-101500",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome: "Implementation validated, but PR #20 remains open and unmerged.",
        nextAction: "Operator reviews open PR #20 before merge.",
        resumePrompt: "Resume after PR #20 is merged.",
        evidence: "PR #20 open; validation passed.",
        traceSummary: "Worker tried to report success with open PR #20.",
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.scheduler?.runState).toBe("succeeded");
    expect(kanban.currentLane).toBe(metadata().currentLane);
    expect(kanban.substate).toBe(metadata().substate);
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Implementation validated, but PR #20 remains open and unmerged.",
    );
    expect(kanban.repositories).toEqual(metadata().repositories);
  });

  it("auto-merge narrative cannot generate evidence-pending or Done", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:05",
      request: {
        runState: "succeeded",
        runId: "workflow-20260605-101500",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome:
          "PR #20 opened, safe auto-merge preconditions satisfied, merged PR #20, post-merge smoke passed.",
        nextAction: "All lifecycle requirements complete; await operator close confirmation.",
        resumePrompt: "Review recorded validation and smoke evidence.",
        evidence:
          "Terminal handoff: PR: https://github.com/OWNER/repohub-gui/pull/20; PR #20 merged; CI green; validation and dev-app smoke passed.",
        traceSummary: "Worker safely merged PR #20 and recorded post-merge smoke.",
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.scheduler?.runState).toBe("succeeded");
    expect(kanban.currentLane).toBe(metadata().currentLane);
    expect(kanban.substate).toBe(metadata().substate);
  });

  it("physical settlement needs no prose PR ritual and cannot replace delivery evidence", () => {
    expect(() =>
      buildKanbanSchedulerFiles({
        task: task(),
        existingKanbanContent: JSON.stringify(metadata()),
        existingTraceContent: "# Trace\n",
        timestamp: "2026-06-05 11:07",
        request: {
          runState: "succeeded",
          runId: "workflow-20260605-101500",
          attempt: 1,
          controller: "gui-kanban-one-click",
          lastOutcome: "Task completed and validation passed.",
          nextAction: "Close task.",
          resumePrompt: "Review evidence.",
          evidence: "Validation and smoke passed.",
          traceSummary: "Worker completed task.",
        },
      }),
    ).not.toThrow();

    const noPr = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:08",
      request: {
        runState: "succeeded",
        runId: "workflow-20260605-101501",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome: "Docs-only audit task completed.",
        nextAction: "Close task.",
        resumePrompt: "Review recorded audit evidence.",
        evidence:
          "Terminal handoff:\nPR: N/A — docs/audit-only task with no source branch. Validation passed.",
        traceSummary: "Worker completed no-PR task.",
      },
    });

    const reported = JSON.parse(noPr.kanbanContent) as KanbanMetadata;
    expect(reported.handoffEvidence).toBe(metadata().handoffEvidence);
    expect(reported.currentLane).toBe(metadata().currentLane);
    expect(reported.repositories).toEqual(metadata().repositories);
  });

  it("accepts already-closed metadata for physical settlement without a pre-close ritual", () => {
    expect(() =>
      assertKanbanFinalizationState(
        JSON.stringify(
          metadata({
            currentLane: "Done",
            substate: "Complete",
            scheduler: scheduler({ runState: "succeeded" }),
          }),
        ),
      ),
    ).not.toThrow();
  });

  it("physical success cannot clear an explicit human merge approval gate", () => {
    const gated = metadata({
      hitlGates: { qaManualSmoke: false, reviewPr: true, deployRelease: false },
    });
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(gated),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:10",
      request: {
        runState: "succeeded",
        runId: "workflow-20260605-101500",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome:
          "Validation passed, but explicit approval required before merge by task files.",
        nextAction: "Operator grants human merge approval.",
        resumePrompt: "Resume after human merge approval.",
        evidence: "Validation and smoke passed; approval gate remains.",
        traceSummary: "Worker stopped for explicit merge approval.",
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.scheduler?.runState).toBe("succeeded");
    expect(kanban.substate).toBe(gated.substate);
    expect(kanban.hitlGates).toEqual(gated.hitlGates);
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Validation passed, but explicit approval required before merge by task files.",
    );
  });

  it("records failed physical outcomes without converting prose to delivery or phase facts", () => {
    const ciFailed = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:15",
      request: {
        runState: "failed",
        runId: "workflow-20260605-101501",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome: "GitHub Actions CI failed on cargo clippy.",
        nextAction: "Fix failing CI check.",
        resumePrompt: "Resume after CI failure is fixed.",
        evidence: "CI failed on cargo clippy.",
        traceSummary: "Dispatcher recorded CI failure.",
      },
    });

    const validationFailed = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 11:20",
      request: {
        runState: "failed",
        runId: "workflow-20260605-101502",
        attempt: 1,
        controller: "gui-kanban-one-click",
        lastOutcome: "Dev-app smoke failed before PR open.",
        nextAction: "Fix smoke failure.",
        resumePrompt: "Resume after smoke failure is fixed.",
        evidence: "Smoke failed locally.",
        traceSummary: "Dispatcher recorded validation failure.",
      },
    });

    for (const observed of [ciFailed, validationFailed]) {
      expect(JSON.parse(observed.kanbanContent)).toMatchObject({
        currentLane: metadata().currentLane,
        substate: metadata().substate,
        scheduler: { runState: "failed" },
        guardrails: metadata().guardrails,
      });
    }
  });

  it("persists task path, version, and continuation fields for resumed runs", () => {
    const built = buildKanbanSchedulerFiles({
      task: task({ path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc" }),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 12:00",
      request: {
        runState: "running",
        runId: "workflow-20260605-120000",
        attempt: 1,
        controller: "gui-kanban-one-click",
        piSession: "kanban-task-workflow-20260605-120000-r2 cockpit:9",
        piSessionPath: "/Users/test/.pi/agent/sessions/ws/run.jsonl",
        continuationOf: "kanban-task-workflow-20260605-120000 cockpit:7",
        executionModel: "anthropic/claude-sonnet (Pi current model)",
        nextAction: "Continue resumed session.",
        resumePrompt: "Resume preserved session.",
        evidence: "resumed cockpit 9",
        traceSummary: "Replacement session started.",
      },
    });

    expect((JSON.parse(built.kanbanContent) as KanbanMetadata).scheduler).toMatchObject({
      taskPath: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      version: null,
      piSessionPath: "/Users/test/.pi/agent/sessions/ws/run.jsonl",
      continuationOf: "kanban-task-workflow-20260605-120000 cockpit:7",
      executionModel: "anthropic/claude-sonnet (Pi current model)",
    });
  });

  it.each([
    "idle",
    "queued",
    "preflight",
    "starting",
    "running",
    "pausing",
    "stopping",
    "handoff-writing",
    "succeeded",
    "blocked",
    "needs-operator",
    "failed",
    "timeout",
  ] as const)(
    "allows closed recorded %s runs on unfinished tasks without interruption prose",
    (runState) => {
      const recorded = task({
        kanban: metadata({
          substate: "Done evidence pending",
          handoffResumePrompt: null,
          scheduler: scheduler({ runState, piSession: "rpc-1 cockpit:7", lastOutcome: null }),
        }),
      });
      const before = structuredClone(recorded);
      const local = { localSessionPath: "/fixture/exact.jsonl" };
      expect(deriveKanbanSessionTraceability(recorded, [], local).resumeAvailable).toBe(true);
      expect(deriveKanbanSessionTraceability(recorded, [8], local).resumeAvailable).toBe(true);
      expect(deriveKanbanSessionTraceability(recorded, [7], local).resumeAvailable).toBe(false);
      expect(deriveKanbanSessionTraceability(recorded, []).resumeAvailable).toBe(false);
      for (const statusText of ["✅ Done", "❌ Cancelled"]) {
        expect(
          deriveKanbanSessionTraceability({ ...recorded, statusText }, [], local).resumeAvailable,
        ).toBe(false);
      }
      for (const overrides of [
        { runId: null },
        { runId: " " },
        { piSession: null },
        { piSession: "none" },
        { piSession: "rpc-1 cockpit:invalid" },
        { runState: "cancelled" },
        { runState: null },
      ] as const) {
        const invalid = task({ kanban: metadata({ scheduler: scheduler(overrides) }) });
        expect(deriveKanbanSessionTraceability(invalid, [], local).resumeAvailable).toBe(false);
      }
      expect(recorded).toEqual(before);
    },
  );

  it("does not confuse reused cockpit IDs with the recorded RPC worker", () => {
    const recorded = task({
      kanban: metadata({ scheduler: scheduler({ piSession: "rpc-1 cockpit:7" }) }),
    });
    const local = { localSessionPath: "/fixture/exact.jsonl" };
    expect(
      deriveKanbanSessionTraceability(recorded, [7], local, { 7: "other-rpc" }).resumeAvailable,
    ).toBe(true);
    expect(
      deriveKanbanSessionTraceability(recorded, [7], local, { 7: "rpc-1" }).resumeAvailable,
    ).toBe(false);
    const rpcOnly = task({ kanban: metadata({ scheduler: scheduler({ piSession: "rpc-1" }) }) });
    expect(
      deriveKanbanSessionTraceability(rpcOnly, [7], local, { 7: "rpc-1" }).resumeAvailable,
    ).toBe(false);
  });

  it("derives resume availability from recorded Pi/cockpit session links", () => {
    const runningTask = task({
      kanban: metadata({
        scheduler: scheduler({
          piSession: "kanban-task-workflow-1 cockpit:7",
          lastHeartbeat: "2026-06-05T10:20:00Z",
          lastOutcome: "Pi RPC session started",
        }),
      }),
    });

    expect(deriveKanbanSessionTraceability(runningTask, [7]).resumeAvailable).toBe(false);
    expect(deriveKanbanSessionTraceability(runningTask, []).resumeAvailable).toBe(false);
    const missing = deriveKanbanSessionTraceability(runningTask, [], {
      localSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
    });
    expect(missing.resumeAvailable).toBe(true);
    expect(missing.localSessionPath).toBe("/Users/test/.pi/agent/sessions/workflow-1.jsonl");
    expect(missing.reason).toContain("not live");
  });

  it("derives resume availability for closed operator-gate runs without hiding review context", () => {
    const reviewTask = task({
      id: "T0005",
      slug: "ceo-local-memory-session-architecture",
      statusText: "🟡 In progress",
      kanban: metadata({
        currentLane: "Review/PR",
        substate: "PR open",
        repositories: [
          {
            name: "staffera-v2",
            baseBranch: "main",
            featureBranch: "feature/t0005",
            deployTarget: null,
            pullRequests: [
              {
                number: 353,
                url: "https://github.com/OWNER/staffera-v2/pull/353",
                state: "open",
                ci: "green",
                taskLink: null,
              },
            ],
          },
        ],
        handoffNextAction: "PR #353 is green and open; wait for operator review/merge decision.",
        scheduler: scheduler({
          runState: "needs-operator",
          runId: "workflow-20260624-104134",
          piSession: "kanban-task-workflow-20260624-104134 cockpit:13",
          started: "2026-06-24T10:41:00Z",
          lastHeartbeat: "2026-06-24T13:05:00Z",
          lastOutcome:
            "PR #353 green; terminal verifier RESULT: needs-operator because PR is open.",
        }),
      }),
    });

    expect(deriveKanbanSessionTraceability(reviewTask, []).resumeAvailable).toBe(false);
    const closed = deriveKanbanSessionTraceability(reviewTask, [], {
      localSessionPath: "/Users/test/.pi/agent/sessions/workflow-20260624-104134.jsonl",
    });
    expect(closed.activeRecordedRun).toBe(false);
    expect(closed.liveLinkedSession).toBe(false);
    expect(closed.resumeAvailable).toBe(true);
    expect(closed.reason).toContain("not live");
    expect(reviewTask.kanban?.currentLane).toBe("Review/PR");
    expect(reviewTask.kanban?.repositories[0].pullRequests[0].state).toBe("open");
    expect(deriveKanbanSessionTraceability(reviewTask, [13]).resumeAvailable).toBe(false);
  });

  it("derives resume availability for blocked lifecycle and blocked scheduler runs when closed and local", () => {
    const blockedTask = task({
      id: "T0124",
      slug: "harden-synthetic-form-cleanup",
      statusText: "🔴 Blocked",
      kanban: metadata({
        currentLane: "Review/PR",
        substate: "Blocked",
        handoffNextAction: "Decide next recovery path for failed Deploy PROD/fleet reprovision.",
        handoffResumePrompt:
          "Resume T0124 by opening cockpit session 17 / Pi RPC session kanban-task-workflow-20260720-110645.",
        handoffEvidence: "Durable deploy state still 0/101 succeeded and 101/101 remaining.",
        scheduler: scheduler({
          runState: "blocked",
          runId: "workflow-20260720-110645",
          piSession: "kanban-task-workflow-20260720-110645 cockpit:17",
          piSessionName: "T0124 harden-synthetic-form-cleanup",
          piSessionPath: "/Users/test/.pi/agent/sessions/t0124.jsonl",
          lastOutcome: "Durable deploy state still 0/101 succeeded and 101/101 remaining.",
        }),
      }),
    });

    const closed = deriveKanbanSessionTraceability(blockedTask, [], {
      localSessionPath: "/Users/test/.pi/agent/sessions/t0124.jsonl",
    });

    expect(closed.resumeAvailable).toBe(true);
    expect(closed.liveLinkedSession).toBe(false);
    expect(closed.cockpitSessionId).toBe(17);
    expect(closed.reason).toContain("not live");
    expect(blockedTask.statusText).toBe("🔴 Blocked");
    expect(blockedTask.kanban?.substate).toBe("Blocked");
    expect(blockedTask.kanban?.scheduler?.runState).toBe("blocked");

    expect(deriveKanbanSessionTraceability(blockedTask, [17]).resumeAvailable).toBe(false);
    expect(deriveKanbanSessionTraceability(blockedTask, []).resumeAvailable).toBe(false);
    expect(
      deriveKanbanSessionTraceability(blockedTask, [], { localSessionPath: null }).resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(
        task({ statusText: "✅ Done", kanban: blockedTask.kanban }),
        [],
        { localSessionPath: "/Users/test/.pi/agent/sessions/t0124.jsonl" },
      ).resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(
        task({
          statusText: "🔴 Blocked",
          kanban: metadata({
            scheduler: scheduler({
              ...blockedTask.kanban!.scheduler!,
              runState: "cancelled",
            }),
          }),
        }),
        [],
        { localSessionPath: "/Users/test/.pi/agent/sessions/t0124.jsonl" },
      ).resumeAvailable,
    ).toBe(false);
  });

  it.each(["Preserved Pi session", "Preserved AI session"])(
    "recognizes %s in stored status without changing the historical record",
    (lastOutcome) => {
      const recordedTask = task({
        kanban: metadata({ scheduler: scheduler({ runState: "failed", lastOutcome }) }),
      });
      const result = deriveKanbanSessionTraceability(recordedTask, [], {
        localSessionPath: "/exact/session.jsonl",
      });
      expect(result.resumeAvailable).toBe(true);
      expect(recordedTask.kanban?.scheduler?.lastOutcome).toBe(lastOutcome);
      expect(deriveKanbanSessionTraceability(recordedTask, []).resumeAvailable).toBe(false);
    },
  );

  it("does not expose resume for terminal lifecycle tasks or missing scheduler sessions", () => {
    const recorded = metadata({
      substate: "resume available",
      scheduler: scheduler({
        runState: "needs-operator",
        piSession: "kanban-task-workflow-1 cockpit:7",
        lastOutcome: "Recorded Pi RPC session is not live.",
      }),
    });

    expect(
      deriveKanbanSessionTraceability(task({ statusText: "✅ Done", kanban: recorded }), [])
        .resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(task({ statusText: "❌ Cancelled", kanban: recorded }), [])
        .resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(
        task({ kanban: metadata({ scheduler: { ...recorded.scheduler!, runId: null } }) }),
        [],
      ).resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(
        task({ kanban: metadata({ scheduler: { ...recorded.scheduler!, piSession: null } }) }),
        [],
      ).resumeAvailable,
    ).toBe(false);
    expect(
      deriveKanbanSessionTraceability(
        task({
          kanban: metadata({ scheduler: { ...recorded.scheduler!, runState: "succeeded" } }),
        }),
        [],
      ).resumeAvailable,
    ).toBe(false);
  });

  it("builds missing-session reconciliation and preserved-session resume prompts", () => {
    const interruptedTask = task({
      kanban: metadata({
        scheduler: scheduler({
          piSession: "kanban-task-workflow-1 cockpit:7",
          started: "2026-06-05T10:15:00Z",
          lastHeartbeat: "2026-06-05T10:20:00Z",
          pauseRequested: false,
          stopRequested: false,
          stopReason: null,
          lastOutcome: "Pi RPC session started",
        }),
      }),
    });

    const request = buildMissingSessionReconciliationRequest({
      task: interruptedTask,
      timestamp: "2026-06-05 10:30",
    });
    expect(request?.runState).toBe("needs-operator");
    expect(request?.lastOutcome).toContain("is not live");
    expect(request?.resumePrompt).toContain("checklist.md, plan.md, trace.md, and kanban.json");
  });
});
