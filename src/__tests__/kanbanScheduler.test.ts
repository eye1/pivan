import { bundledPrompt } from "./fixtures/bundledPrompts";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { TaskSummary } from "../types";
import type { KanbanMetadata } from "../shared/kanban";
import {
  assertKanbanFinalizationState,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  deriveKanbanSessionTraceability,
  resolveKanbanLiveSession,
  formatSchedulerSessionCost,
  normalizeKanbanStartHitlGates,
} from "../features/kanban/model/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban/index";
import {
  updateKanbanPlanningSessionCostContent,
  updateKanbanSchedulerSessionCostContent,
} from "../features/kanban/model/kanbanMetadataWriter";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readBundledPromptTemplate } from "../services/promptTemplates";

vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));
import { buildKanbanRunningResumePrompt } from "../features/kanban/model/kanbanHandoffPrompts";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import extensionWire from "../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json";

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

describe("exact current Kanban worker identity", () => {
  it("resolves the uniquely connected original transcript after RPC/cockpit identity changes", () => {
    expect(
      resolveKanbanLiveSession(
        "old cockpit:12",
        "/saved/run.jsonl",
        [37],
        { 37: "new" },
        { new: "/saved/run.jsonl" },
      ),
    ).toEqual({ rpcSessionId: "new", cockpitSessionId: 37 });
  });

  it.each([
    ["/foreign/run.jsonl", [37], { 37: "new" }, { new: "/saved/run.jsonl" }],
    ["/saved/run.jsonl", [12], { 12: "new" }, { new: "/saved/fork.jsonl" }],
    ["/saved/run.jsonl", [12], { 12: "old" }, { old: "/saved/fork.jsonl" }],
    ["/saved/run.jsonl", [], { 37: "new" }, { new: "/saved/run.jsonl" }],
    ["/saved/run.jsonl", [37], { 37: "new" }, { new: null }],
    ["run.jsonl", [37], { 37: "new" }, { new: "run.jsonl" }],
    [
      "/saved/run.jsonl",
      [37, 38],
      { 37: "new", 38: "other" },
      { new: "/saved/run.jsonl", other: "/saved/run.jsonl" },
    ],
  ] as const)(
    "rejects foreign, forked, disconnected, unknown, relative or ambiguous identity %#",
    (path, ids, mapping, paths) => {
      expect(resolveKanbanLiveSession("old cockpit:12", path, ids, mapping, paths)).toBeNull();
    },
  );
});

describe("kanbanScheduler", () => {
  it("does not turn a proposal's stale recorded worker into implementation Resume authority", () => {
    const proposed = task({
      statusText: "🔵 Proposed",
      kanban: metadata({ scheduler: scheduler({ runState: "succeeded" }) }),
    });
    expect(
      deriveKanbanSessionTraceability(proposed, [], { localSessionPath: "/saved/session.jsonl" })
        .resumeAvailable,
    ).toBe(false);
    expect(deriveSingleCardDispatcherEligibility(proposed).eligible).toBe(false);
  });
  it.each(["Coding", "QA", "Review/PR", "Integrate"] as const)(
    "reaffirms explicit %s lane/state during same-run updates without granting action permission",
    (lane) => {
      const saved = metadata({
        currentLane: lane,
        substate: "Blocked",
        scheduler: scheduler(),
        guardrails: [
          {
            label: "Smoke",
            checked: false,
            status: "failed",
            group: null,
            evidence: "failed-smoke.log",
            reason: null,
            command: null,
          },
        ],
        hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
      });
      const built = buildKanbanSchedulerFiles({
        task: task({ kanban: saved }),
        existingKanbanContent: JSON.stringify(saved),
        existingTraceContent: "# Trace\n",
        timestamp: "2026-10-04T10:00:00Z",
        request: {
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-dispatcher",
          nextAction: "Inspect the failing smoke.",
          resumePrompt: "Resume inspection.",
          traceSummary: "Inspection continues.",
          evidence: "Failed smoke remains recorded; inspection only.",
          hitlGates: saved.hitlGates!,
        },
      });
      const actual = JSON.parse(built.kanbanContent) as KanbanMetadata;
      expect(actual.currentLane).toBe(lane);
      expect(actual.substate).toBe("Blocked");
      expect(actual.guardrails).toEqual(saved.guardrails);
      expect(actual.hitlGates).toEqual(saved.hitlGates);
      expect(actual.forbiddenActions).toEqual(saved.forbiddenActions);
      expect(built.traceContent).toContain(
        `Lane/state: ${lane} / Blocked. Next action: Inspect the failing smoke.`,
      );
    },
  );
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

  it("does not create kanban.json just to record planning cost", () => {
    expect(
      updateKanbanPlanningSessionCostContent({
        existingKanbanContent: null,
        cost: 0,
        timestamp: "2026-08-13T15:22:00Z",
      }),
    ).toBeNull();
  });

  it("repairs legacy planning-cost-only Intake metadata during guided Create planning cost refresh", () => {
    const legacy = JSON.stringify({
      schemaVersion: 1,
      classification: { workType: "test", area: "kanban" },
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

  it("does not auto-repair customized null creation configuration during cost updates", () => {
    const customized = metadata({
      modeType: null,
      autonomyLevel: null,
      currentLane: "Intake",
      substate: "Ready",
      ownerSession: null,
      scheduler: null,
      handoffNextAction: "Implement the approved ticket after Start",
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
    });
    const saved = { ...customized, opaque: { retain: [null, true] } };
    const updated = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: JSON.stringify(saved),
      cost: 0.125,
      timestamp: "2026-10-30T22:00:00Z",
    });
    const parsed = JSON.parse(updated!);
    expect(parsed).toEqual({
      ...saved,
      planningSessionCostUsd: 0.125,
      lastUpdated: "2026-10-30T22:00:00Z",
    });
    const candidate = task({
      statusText: "🟡 Not started",
      taskCreationState: "finalized",
      kanban: parsed,
    });
    expect(deriveSingleCardDispatcherEligibility(candidate).reasons).toEqual([
      "Workflow mode must be Dispatcher-managed.",
      "Autonomy level must be A1 or higher.",
    ]);
    const corrected = { ...parsed, modeType: "Dispatcher-managed", autonomyLevel: "A3" };
    expect(
      deriveSingleCardDispatcherEligibility({ ...candidate, kanban: corrected }).eligible,
    ).toBe(true);
    for (const control of ["stopRequested", "pauseRequested"] as const) {
      expect(
        deriveSingleCardDispatcherEligibility({
          ...candidate,
          kanban: { ...corrected, scheduler: scheduler({ runState: "idle", [control]: true }) },
        }).eligible,
      ).toBe(false);
    }
    expect(parsed.modeType).toBeNull();
    expect(parsed.scheduler).toBeNull();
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

  it("blocks done tasks, A0 cards and active runs independently of engineering results", () => {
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
    expect(blocked.reasons.join(" ")).not.toContain("operator-only");
    expect(blocked.reasons.join(" ")).toContain("A1 or higher");
    expect(blocked.reasons.join(" ")).not.toContain("failed or needs-operator guardrail");
    expect(blocked.reasons.join(" ")).toContain("already active");
  });

  it("blocks monitor-mode cards until Start workflow initializes Dispatcher-managed mode", () => {
    const blocked = deriveSingleCardDispatcherEligibility(
      task({ kanban: metadata({ modeType: "Monitor" }) }),
    );

    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("Workflow mode must be Dispatcher-managed");
  });

  it("does not apply an automatic attempt budget to explicit Start", () => {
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

    expect(blocked).toEqual({ eligible: true, reasons: [] });
  });

  it("renders the centralized one-session dispatcher prompt template", async () => {
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce(bundledPrompt("kanban-dispatcher"));
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-1",
    });

    expect(prompt).not.toMatch(/deadline/i);
    expect(prompt).toContain("single Pivan Kanban task-run session");
    expect(prompt).toContain("HITL gates:");
    expect(prompt).toContain(
      "pivan-harness task-pr --repo <source-worktree> --task /ws/epics/E0001-test/T0001-test --title",
    );
    expect(prompt).toContain("End the body with this line:\n\nTask: T0148 — pi-rpc-scheduler-poc");
    expect(
      buildKanbanRunningResumePrompt({
        taskId: "T0148",
        cockpitSessionId: 7,
        rpcSessionId: "kanban-task-workflow-1",
        runId: "workflow-1",
      }),
    ).toContain("cockpit session 7 / Pi RPC session kanban-task-workflow-1");
  });

  it.each([false, true])(
    "delivers conditional stop guidance from the bundled asset (review gate: %s)",
    async (reviewPr) => {
      vi.mocked(readBundledPromptTemplate).mockResolvedValue({
        id: "kanban-dispatcher",
        relativePath: "harness-prompts/kanban-dispatcher.md",
        path: "pivan-bundled://harness-prompts/kanban-dispatcher.md",
        content: readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8"),
      });
      const input = {
        task: task(),
        metadata: metadata(),
        runId: "stop-context-run",
        hitlGates: { reviewPr },
      };
      const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
      expect(prompt).toContain(input.runId);
      expect(prompt).toContain(input.task.path);
      expect(prompt).toContain("Task-specific forbidden actions: merge, deploy.");
      expect(prompt).toContain(reviewPr ? "Review/PR gate:" : "Selected HITL gates: none");
      expect(prompt).not.toMatch(/{{|}}/);
      expect(prompt).toContain("pivan-harness task-ci-wait");
      expect(prompt).toContain("pivan-harness task-pr-merge");
      const finalResponse = prompt.split("## 5. Stopping and reporting")[1]?.split("## 6.")[0];
      expect(finalResponse).toContain("## Task handoff <!-- pivan-task-handoff: done -->");
      expect(finalResponse).toContain("`PR | What it delivered | State`");
      expect(finalResponse).toContain("`PR: N/A — <concrete reason>`");
      expect(finalResponse).toContain("**Needs you:**");
      expect(finalResponse).toContain("**Worth knowing:** omit unless an exception matters");
      expect(finalResponse).not.toMatch(
        /PR: <url>|validation commands|worktree\/branch state|RESULT/,
      );
    },
  );

  it("delivers shared existing-worker boundaries without removing operator-directed starts", async () => {
    vi.mocked(readBundledPromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      relativePath: "harness-prompts/kanban-dispatcher.md",
      path: "pivan-bundled://harness-prompts/kanban-dispatcher.md",
      content: readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8"),
    });
    const input = { task: task(), metadata: metadata(), runId: "existing-worker-run" };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    const boundary = prompt
      .split("### Existing worker and operator-directed starts\n")[1]
      ?.split("\n## 2.")[0];
    expect(boundary).toBeTruthy();
    expect(boundary).not.toMatch(/{{|}}/);
    expect(boundary).toContain("`task/SKILL.md` → Unified run contract");
    expect(boundary).toContain("pivan-harness task-start --help");
    expect(boundary).toContain("task-start <absolute-target-path> --operator-message latest");
    expect(boundary).toContain("--approve-chain --operator-message latest");
    expect(boundary).toContain("--revoke");
    const owner = readFileSync("src-tauri/harness-skills/.agents/skills/task/SKILL.md", "utf8");
    expect(owner).toContain("## Unified run contract\n");
  });

  it("renders reworded bundled templates without losing dynamic context", async () => {
    const content = readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8");
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
      id: "kanban-dispatcher",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      path: "/ws/.agents/prompts/kanban-dispatcher.md",
      content: `# Operator task run\n${content.replace(/^HITL gates:$/m, "Human gates:")}\nCustom instructions: preserve the incident worktree.`,
    });
    const input = { task: task(), metadata: metadata(), runId: "customized-run" };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(prompt).toContain("# Operator task run");
    expect(prompt).toContain("Custom instructions: preserve the incident worktree.");
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce(bundledPrompt("kanban-dispatcher"));
    const original = await renderWorkspaceSingleCardDispatcherPrompt(input);
    for (const rendered of [prompt, original]) {
      expect(rendered).toContain("customized-run");
      expect(rendered).toContain(input.task.path);
      expect(rendered).toContain("Task-specific forbidden actions: merge, deploy.");
      expect(rendered).not.toMatch(/{{|}}/);
      expect(rendered).toContain(
        'pivan-harness smoke-evidence --source-worktree "$PIVAN_SOURCE_WORKTREE"',
      );
      expect(rendered).toContain('--task-path "$PIVAN_TASK_PATH"');
      expect(rendered).toContain('--analysis "<actual visual inspection result>"');
      expect(rendered).toContain("Recording screenshot evidence");
    }
  });

  it.each([
    ["unknown", (text: string) => `${text}\n{{unknown}}`, /unknown placeholder/],
    ["malformed", (text: string) => `${text}\n{{broken`, /unresolved placeholder syntax/],
    [
      "missing gates",
      (text: string) => text.replace("{{hitlGateSummary}}", ""),
      /required placeholder/,
    ],
  ])("rejects %s dispatcher template structure", async (_scenario, change, error) => {
    const content = readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8");
    vi.mocked(readBundledPromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      path: "/ws/.agents/prompts/kanban-dispatcher.md",
      content: change(content),
    });
    await expect(
      renderWorkspaceSingleCardDispatcherPrompt({
        task: task(),
        metadata: metadata(),
        runId: "invalid-run",
      }),
    ).rejects.toThrow(error);
  });

  it("preserves all selected HITL gates in workspace recovery guidance", async () => {
    vi.mocked(readBundledPromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      path: "/ws/.agents/prompts/kanban-dispatcher.md",
      content: readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8"),
    });
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "saved-gates",
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
    });
    expect(prompt).toContain("QA manual smoke gate:");
    expect(prompt).toContain("Review/PR gate:");
    expect(prompt).toContain("Deploy/release gate:");
    expect(prompt).toContain("overrides safe auto-merge for this run");
  });

  it("builds a one-session task-run prompt from task metadata", async () => {
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce(bundledPrompt("kanban-dispatcher"));
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-20260605-101500",
    });

    expect(prompt).toContain("workflow-20260605-101500");
    expect(prompt).toContain("Task-state path: /ws/epics/E0001-test/T0001-test");
    expect(prompt).toContain("Selected HITL gates: none");
    expect(prompt).toContain(
      "Task-specific allowed actions: read task artifacts, update task handoff.",
    );
    expect(prompt).toContain("Task-specific forbidden actions: merge, deploy.");
    expect(prompt).toContain("\nTask: T0148 — pi-rpc-scheduler-poc");
    expect(prompt).not.toMatch(/- Checklist:|- Task folder:/);
    expect(prompt).not.toMatch(/{{|}}/);
  });

  it("adds selected HITL gate instructions to the one-session prompt", async () => {
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce(bundledPrompt("kanban-dispatcher"));
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-20260605-101500",
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
    });

    expect(prompt).toContain("Selected HITL gates for this run:");
    expect(prompt).toContain(
      "QA manual smoke gate: run required validation and agent/app smoke first",
    );
    expect(prompt).toContain("terminalize as needs-operator before Review/PR");
    expect(prompt).toContain(
      "Review/PR gate: open or update the PR, capture bounded one-shot PR/check metadata",
    );
    expect(prompt).toContain("Do not wait/poll solely for hosted remote CI");
    expect(prompt).toContain(
      "pending required hosted checks still block merge, not PR publication",
    );
    expect(prompt).toContain("overrides safe auto-merge for this run");
    expect(prompt).toContain("Deploy/release gate: terminalize as needs-operator");
    expect(prompt).toContain("before a deployment-triggering merge or any deploy/release action");
    expect(prompt).toContain("A separately accepted lifecycle completion never satisfies them");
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
      existingKanbanContent: JSON.stringify(metadata({ handoffNextAction: "Old" })),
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
        nextAction: "Observe run.",
        resumePrompt: "Resume run.",
        evidence: "cockpit 7",
        traceSummary: "Dispatcher started.",
        hitlGates: { qaManualSmoke: true, reviewPr: false, deployRelease: false },
      },
    });

    const kanban = JSON.parse(built.kanbanContent) as KanbanMetadata;
    expect(kanban.schemaVersion).toBe(1);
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
    expect(kanban.substate).toBe("Running");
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
    expect(kanban.currentLane).toBe("Coding");
    expect(kanban.substate).toBe("Needs operator");
    expect(kanban.pushback?.returnCriteria).toContain("authorized analysis/repair may continue");
  });

  it("preserves worker success and open-PR observations without granting completion", () => {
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
    expect(kanban.currentLane).toBe("Coding");
    expect(kanban.substate).toBe("Worker settled");
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Implementation validated, but PR #20 remains open and unmerged.",
    );
  });

  it("preserves stage on worker settlement even with merged-PR narrative", () => {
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
    expect(kanban.currentLane).toBe("Coding");
    expect(kanban.substate).toBe("Worker settled");
  });

  it("records worker outcomes without a mandatory PR sentence", () => {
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

    expect((JSON.parse(noPr.kanbanContent) as KanbanMetadata).handoffEvidence).toContain(
      "PR: N/A — docs/audit-only task",
    );
  });

  it("ignores optional selectors without prose requirements or interpretation", () => {
    const selectedTask = task();
    const terminalReadinessContent = JSON.stringify({
      protocol: "pivan-terminal-readiness",
      version: 1,
      mode: "structured",
      consumers: ["terminal-verifier/1", "task-finalizer/1", "delegated-merge/1", "app-handoff/1"],
      workspace: "/ws",
      task: selectedTask.path.slice("/ws/".length),
    });
    for (const narrative of [
      "Explanation only.",
      "PR open; approval required; hypothetical runtime error; local validation failed.",
      "nonvisual temporary local artifacts",
    ]) {
      const input = {
        task: selectedTask,
        existingKanbanContent: JSON.stringify(metadata()),
        existingTraceContent: "# Trace\n",
        timestamp: "2026-06-05 11:08",
        terminalReadinessContent,
        request: {
          runState: "succeeded" as const,
          runId: "structured-1",
          attempt: 1,
          controller: "fixture",
          nextAction: narrative,
          resumePrompt: narrative,
          evidence: narrative,
          traceSummary: narrative,
          lastOutcome: narrative,
        },
      };
      const saved = JSON.parse(buildKanbanSchedulerFiles(input).kanbanContent) as KanbanMetadata;
      expect(saved.scheduler?.runState).toBe("succeeded");
      expect(saved.currentLane).toBe("Coding");
      expect(saved.substate).toBe("Worker settled");
      expect(saved.handoffEvidence).toBe(narrative);
      for (const selector of [undefined, null, "{}", "broken", '{"task":"foreign"}']) {
        expect(
          buildKanbanSchedulerFiles({ ...input, terminalReadinessContent: selector }).kanbanContent,
        ).toBe(buildKanbanSchedulerFiles(input).kanbanContent);
      }
    }
  });

  it("accepts supported lifecycle state independently of worker success", () => {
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
    expect(() => assertKanbanFinalizationState("broken")).toThrow();
  });

  it("preserves pending human review without fabricating a worker outcome", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(metadata()),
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
    expect(kanban.substate).toBe("Worker settled");
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Validation passed, but explicit approval required before merge by task files.",
    );
  });

  it("records an explicit failed worker without classifying its prose as CI or validation", () => {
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

    expect(JSON.parse(ciFailed.kanbanContent)).toMatchObject({
      currentLane: "Coding",
      substate: "Run failed",
    });
    expect(JSON.parse(validationFailed.kanbanContent)).toMatchObject({
      currentLane: "Coding",
      substate: "Run failed",
    });
  });

  it("preserves opaque additions on same-run scheduler and explicit known-gate updates", () => {
    const built = buildKanbanSchedulerFiles({
      task: task(),
      existingKanbanContent: JSON.stringify(extensionWire),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-10-09T01:00:00Z",
      request: {
        runState: "failed",
        runId: "extension-run",
        attempt: 1,
        controller: "gui-kanban-one-click",
        piSession: "rpc-extension cockpit:7",
        nextAction: "Diagnose",
        resumePrompt: "Continue exact session",
        evidence: "Failure retained",
        traceSummary: "Same-run observation",
        hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: false },
      },
    });
    const saved = JSON.parse(built.kanbanContent);
    for (const key of [
      "future",
      "__proto__",
      "repositories",
      "guardrails",
      "remoteCi",
      "historicalExecutionEvidence",
    ]) {
      expect(saved[key]).toEqual(extensionWire[key as keyof typeof extensionWire]);
    }
    expect(saved.pushback.future).toEqual(extensionWire.pushback.future);
    expect(saved.pushback.observed).toBe("failed");
    expect(saved.scheduler.future).toEqual(extensionWire.scheduler.future);
    expect(saved.scheduler.stopRequested).toBe(true);
    expect(saved.scheduler.runState).toBe("failed");
    expect(saved.scheduler).not.toHaveProperty("deadline");
    expect(saved.hitlGates.futureApproval).toEqual(extensionWire.hitlGates.futureApproval);
    expect(saved.hitlGates.qaManualSmoke).toBe(true);
    expect(saved.transitions[0]).toEqual(extensionWire.transitions[0]);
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

  it("keeps the recorded session resumable after reopening a task settled to idle", () => {
    const path = "/fixture/closed-run.jsonl";
    const prior = scheduler({ piSession: "rpc-1 cockpit:7", piSessionPath: path });
    const closed = task({
      statusText: "✅ Done",
      kanban: metadata({
        currentLane: "Done",
        ownerSession: null,
        scheduler: { ...prior, runState: "idle" },
        historicalExecutionEvidence: [{ field: "scheduler", value: prior, reason: "closed" }],
      }),
    });
    const reopened = {
      ...closed,
      statusText: "🟡 In progress",
      kanban: { ...closed.kanban!, currentLane: "Coding" as const },
    };
    const local = { localSessionPath: path };
    expect(deriveKanbanSessionTraceability(closed, [], local).resumeAvailable).toBe(false);
    expect(deriveSingleCardDispatcherEligibility(reopened).reasons.join(" ")).not.toContain(
      "already active",
    );
    expect(deriveKanbanSessionTraceability(reopened, [], local)).toMatchObject({
      resumeAvailable: true,
      localSessionPath: path,
    });
  });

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
