import { describe, expect, it } from "vitest";
import type { KanbanMetadata, TaskSummary } from "../types";
import {
  buildKanbanSchedulerFiles,
  buildSingleCardDispatcherPrompt,
  deriveSingleCardDispatcherEligibility,
} from "../lib/kanbanScheduler";
import { makeTaskSummary } from "./factories";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Hybrid scheduler POC",
    autonomyLevel: "A2",
    ownerSession: "agent",
    lastUpdated: "2026-06-05 10:00",
    allowedActions: ["read task artifacts", "update task handoff"],
    forbiddenActions: ["merge", "deploy"],
    timeBudget: "30 min",
    stopConditions: ["guardrail fails"],
    lanePersona: "dispatcher implementer",
    currentLane: "Coding",
    substate: "Ready",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-t148",
    pr: null,
    deployTarget: "none",
    guardrails: [],
    handoffNextAction: "Start dispatcher.",
    handoffResumePrompt: "Resume dispatcher.",
    handoffEvidence: "trace.md",
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}

function task(overrides: Partial<TaskSummary> = {}) {
  return makeTaskSummary({
    id: "T148",
    slug: "pi-rpc-scheduler-poc",
    latestVersion: "v1",
    statusText: "🟡 In progress",
    kanban: metadata(),
    ...overrides,
  });
}

describe("kanbanScheduler", () => {
  it("allows one explicit A1/A2 non-operator lane card", () => {
    expect(deriveSingleCardDispatcherEligibility(task())).toEqual({ eligible: true, reasons: [] });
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
          scheduler: {
            runState: "running",
            runId: "sched-1",
            attempt: 1,
            controller: "gui-single-card-dispatcher",
            piSession: "rpc-1",
            started: null,
            deadline: null,
            lastHeartbeat: null,
            pauseRequested: null,
            stopRequested: null,
            stopReason: null,
            lastOutcome: null,
          },
        }),
      }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("not dispatchable");
    expect(blocked.reasons.join(" ")).toContain("operator-only");
    expect(blocked.reasons.join(" ")).toContain("A1 or higher");
    expect(blocked.reasons.join(" ")).toContain("failed or needs-operator guardrail");
    expect(blocked.reasons.join(" ")).toContain("already running");
  });

  it("builds a bounded dispatcher prompt from task metadata", () => {
    const prompt = buildSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "sched-20260605-101500",
      deadline: "2026-06-05 10:45",
    });

    expect(prompt).toContain("single-card dispatcher");
    expect(prompt).toContain("Allowed actions: read task artifacts, update task handoff");
    expect(prompt).toContain("Forbidden actions: merge, deploy");
    expect(prompt).toContain("Do not push, merge, deploy");
  });

  it("writes parser-compatible Scheduler, Handoff, and trace checkpoints", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: "# Kanban\n\n## Handoff\n\n**Next action:** Old\n",
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 10:15",
      request: {
        runState: "running",
        runId: "sched-20260605-101500",
        attempt: 1,
        controller: "gui-single-card-dispatcher",
        piSession: "rpc-1 cockpit:7",
        deadline: "2026-06-05 10:45",
        lastOutcome: "Pi RPC session started",
        nextAction: "Observe run.",
        resumePrompt: "Resume run.",
        evidence: "cockpit 7",
        traceSummary: "Dispatcher started.",
      },
    });

    expect(built.kanbanContent).toContain("## Scheduler");
    expect(built.kanbanContent).toContain("**Run state:** running");
    expect(built.kanbanContent).toContain("**Run ID:** sched-20260605-101500");
    expect(built.kanbanContent).toContain("**Pi session:** rpc-1 cockpit:7");
    expect(built.kanbanContent).toContain("**Next action:** Observe run.");
    expect(built.traceContent).toContain("### 2026-06-05 10:15 — Scheduler dispatcher");
    expect(built.traceContent).toContain("Dispatcher started.");
  });

  it("writes structured pushback for needs-operator outcomes", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: "# Kanban\n",
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05 10:30",
      request: {
        runState: "needs-operator",
        runId: "sched-20260605-101500",
        attempt: 1,
        controller: "gui-single-card-dispatcher",
        lastOutcome: "Worker requested merge approval.",
        nextAction: "Operator review required.",
        resumePrompt: "Resume after operator decision.",
        evidence: "Pi session rpc-1",
        traceSummary: "Dispatcher needs operator.",
      },
    });

    expect(built.kanbanContent).toContain("## Pushback");
    expect(built.kanbanContent).toContain("**Failed check:** Scheduler dispatcher outcome");
    expect(built.kanbanContent).toContain("**Observed:** Worker requested merge approval.");
    expect(built.kanbanContent).toContain("**Return criteria:** Operator resolves the blocker");
  });
});
