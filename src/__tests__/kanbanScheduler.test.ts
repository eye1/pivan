import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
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
import { buildSingleCardDispatcherPrompt } from "../features/kanban/model/kanbanPromptTemplate";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban/index";
import {
  updateKanbanPlanningSessionCostContent,
  updateKanbanSchedulerSessionCostContent,
} from "../features/kanban/model/kanbanMetadataWriter";
import {
  renderSingleCardDispatcherPrompt,
  renderWorkspaceSingleCardDispatcherPrompt,
} from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";

vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
import { buildKanbanRunningResumePrompt } from "../features/kanban/prompts/kanbanHandoffPrompts";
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

  it("initializes missing kanban.json for guided Create planning cost in Intake", () => {
    const created = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: null,
      cost: 0,
      timestamp: "2026-08-13T15:22:00Z",
    });
    const parsed = JSON.parse(created ?? "{}") as KanbanMetadata;

    expect(parsed.schemaVersion).toBe(1);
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

  it("renders the centralized one-session dispatcher prompt template", () => {
    const prompt = renderSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-1",
    });

    expect(prompt).not.toMatch(/deadline/i);
    expect(prompt).toContain("single Pivan Kanban task-run session");
    expect(prompt).toContain("Run contract:");
    expect(prompt).toContain("HITL gate selection:");
    expect(prompt).toContain(
      "pivan-harness task-pr --repo <source-worktree> --task /ws/epics/E0001-test/T0001-test --title",
    );
    expect(prompt).toContain("## Pivan task\n\n- Task: T0148 — pi-rpc-scheduler-poc");
    expect(
      buildKanbanRunningResumePrompt({
        taskId: "T0148",
        cockpitSessionId: 7,
        rpcSessionId: "kanban-task-workflow-1",
        runId: "workflow-1",
      }),
    ).toContain("cockpit session 7 / Pi RPC session kanban-task-workflow-1");
  });

  it.each([
    [
      "adjacent editor blank with unknown cause",
      "Unknown root cause alone is not ambiguous product intent",
    ],
    [
      "small necessary pre-existing correction",
      "including pre-existing adjacent bugs or deterministic test/fixture flakiness",
    ],
    ["outside proposed files", "Outside the initial file list alone is not an approval gate"],
    [
      "transient readiness failure",
      "one same-content retry is allowed only for an evidence-backed transient",
    ],
    [
      "useful changed hypothesis after repeated failure",
      "Continue while useful new evidence and a safe next hypothesis remain",
    ],
    ["unchanged no-progress loop", "Stop unchanged rerun loops"],
    [
      "ambiguous intent or broad redesign",
      "Ask before ambiguous intended behavior, public/API redesign or material scope growth",
    ],
    [
      "no-touch and saved human gates",
      "Explicit no-touch exclusions and saved task/epic/repo human gates still win",
    ],
    [
      "weakening tests to green",
      "Never skip/quarantine tests, weaken assertions or change expectations merely to pass",
    ],
    [
      "focused pass without final smoke",
      "Failed/incomplete local validation or required smoke blocks publication, merge and Done",
    ],
  ])(
    "preserves recovery/refusal contract for %s in both render paths",
    async (_scenario, clause) => {
      const input = { task: task(), metadata: metadata(), runId: "recovery-smoke" };
      const content = readFileSync(
        "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
        "utf8",
      );
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValue({
        id: "kanban-dispatcher",
        relativePath: ".agents/prompts/kanban-dispatcher.md",
        path: "/ws/.agents/prompts/kanban-dispatcher.md",
        content: `${content}\nOperator customization: never touch the incident worktree.`,
      });
      const prompts = [
        renderSingleCardDispatcherPrompt(input),
        await renderWorkspaceSingleCardDispatcherPrompt(input),
      ];
      for (const prompt of prompts) {
        expect(prompt).toContain(clause);
        expect(prompt).toContain("pivan-harness kanban-transition <task-path>");
        expect(prompt).toContain(
          'pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE"',
        );
        expect(prompt).not.toContain("kanban_session_transition.py");
        expect(prompt).not.toContain("pr_smoke_assets.sh");
        expect(prompt).toContain(
          "delivery gates, not automatic stops to authorized diagnosis or eligible repair",
        );
        expect(prompt).not.toContain("stop for repeated, ambiguous or safety-sensitive failures");
        expect(prompt).not.toMatch(
          /failed local validation\/smoke[,;].*(?:remain stops|still stop)/,
        );
        expect(prompt).toContain("Task-specific forbidden actions: merge, deploy.");
      }
      expect(prompts[1]).toContain("Operator customization: never touch the incident worktree.");
    },
  );

  it("renders adaptive validation and retained gates through both prompt paths", async () => {
    const content = readFileSync(
      "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
      "utf8",
    );
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      path: "/ws/.agents/prompts/kanban-dispatcher.md",
      content: `${content}\nOperator customization: keep platform checks local.`,
    });
    const input = { task: task(), metadata: metadata(), runId: "adaptive-smoke" };
    const prompts = [
      renderSingleCardDispatcherPrompt(input),
      await renderWorkspaceSingleCardDispatcherPrompt(input),
    ];
    for (const prompt of prompts) {
      for (const clause of [
        "local and hosted CI as development bottlenecks",
        "heavy suites/process and parallel worktrees",
        "whole-branch and incoming impact",
        "staged/unstaged/untracked inputs, rename/delete and environment",
        "Synchronization alone is not a reason for a full rerun",
        "retain evidence only for demonstrably unchanged relevant inputs",
        "never claim an old SHA passed a new head",
        "A justified local subset plus actual source-relevant hosted coverage may suffice",
        "uncertain impact needs broader coverage",
        "Explicit full-profile and local-only/macOS/build/artifact requirements remain binding",
        "Linux success cannot prove macOS behavior",
        "Existing fast/full/focused commands keep their semantics",
        "Hosted coverage replacing required local checks must actually pass",
        "pending/skipped/unavailable is not green",
        "Missing capacity/provenance needs sufficient local alternatives",
        "never a Pi polling loop or protection bypass",
        "async hygiene only when sufficient local coverage does not rely on them",
        "Failed/incomplete local validation or required smoke blocks publication, merge and Done",
        "Task-specific forbidden actions: merge, deploy.",
      ]) {
        expect(prompt).toContain(clause);
      }
      expect(prompt).not.toContain("--targeted-final");
      expect(prompt).not.toContain("run the required final profile on that synchronized head");
    }
    expect(prompts[1]).toContain("Operator customization: keep platform checks local.");
  });

  it("keeps shared recovery guidance and delivery gates consistent", () => {
    for (const path of [
      "docs/agent-task-workflow.md",
      "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md",
    ]) {
      const text = readFileSync(path, "utf8");
      expect(text).toContain(
        "delivery gates, not automatic stops to authorized diagnosis or eligible repair",
      );
      expect(text).toContain("Unknown root cause alone is not ambiguous product intent");
      expect(text).toContain("pre-existing adjacent bugs or deterministic test/fixture flakiness");
      expect(text).toContain(
        "Explicit no-touch exclusions and saved task/epic/repo human gates still win",
      );
      expect(text).toContain(
        "Failed/incomplete local validation or required smoke blocks publication, merge and Done",
      );
      expect(text).not.toMatch(/Stop (?:on|for) repeated, ambiguous or safety-sensitive failures/);
    }
  });

  it("preserves all selected HITL gates in workspace recovery guidance", async () => {
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      path: "/ws/.agents/prompts/kanban-dispatcher.md",
      content: readFileSync(
        "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
        "utf8",
      ),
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
    expect(prompt).toContain(
      "Explicit no-touch exclusions and saved task/epic/repo human gates still win",
    );
  });

  it("renders validation output-budget guardrails in one-session prompts", () => {
    const prompt = renderSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-1",
    });

    expect(prompt).toContain("Keep validation, CI, and log output bounded");
    expect(prompt).toContain("npm run ci:local-full");
    expect(prompt).toContain("fetch and merge current origin/main");
    expect(prompt).toContain("Select sufficient final validation and applicable current smoke");
    expect(prompt).toContain("Avoid pre-sync final runs");
    expect(prompt).toContain("GitHub Actions log/check metadata");
    expect(prompt).toContain("Do not run `sleep`, `gh pr checks --watch`");
    expect(prompt).toContain("repeated `gh pr view ... statusCheckRollup`");
    expect(prompt).toContain(
      "registered task-linked remote CI is or will be handled by Pivan asynchronous hygiene",
    );
    expect(prompt).toContain(
      "Pending or unavailable hosted checks alone are app/runner-owned async hygiene",
    );
    expect(prompt).toContain("GitHub branch protection refuses the merge");
    expect(prompt).toContain("Use bounded one-shot GitHub metadata checks only when needed");
    expect(prompt).toContain("known failed required checks");
    expect(prompt).toContain("unregistered pending evidence");
    expect(prompt).toContain("gh run view --log-failed");
    expect(prompt).toContain("broad logs");
    expect(prompt).toContain("broad searches");
    expect(prompt).toContain(
      "save the full output under workspace-root `tmp/<epic-id>/<task-id>/`",
    );
    expect(prompt).toContain("command result, artifact path, and a bounded excerpt");
    expect(prompt).toContain("80 lines and 220 columns");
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

  it("requires visual screenshot analysis in Kanban task-run prompts", () => {
    const prompt = renderSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-1",
    });
    const scaffoldPrompt = readFileSync(
      "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
      "utf8",
    );

    for (const text of [prompt, scaffoldPrompt]) {
      expect(text).toContain("inspects/reads the captured screenshot/PNG");
      expect(text).toContain("records a concise visual analysis");
      expect(text).toContain("what visible UI state the screenshot shows");
      expect(text).toContain("why it passes or fails");
      expect(text).toContain("A screenshot path, local file, or PR asset link alone is incomplete");
      expect(text).toContain("Screenshot: not applicable — <reason>");
      expect(text).toContain("capture failures still require helper diagnostics");
    }
  });

  it("renders workspace-repo worktree preflight instructions in one-session prompts", () => {
    const prompt = renderSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-1",
    });

    expect(prompt).toContain("For workspace-repo (`pivan-workspace`) source changes");
    expect(prompt).toContain(
      "pivan-harness task-worktree --repo pivan-workspace --branch <branch> --base origin/main",
    );
    expect(prompt).toContain("app-owned canonical worktree");
    expect(prompt).toContain("`--allow-dirty-primary`");
    expect(prompt).toContain("unexplained dirt or an off-main primary remains a stop");
  });

  it("builds a one-session task-run prompt from task metadata", () => {
    const prompt = buildSingleCardDispatcherPrompt({
      task: task(),
      metadata: metadata(),
      runId: "workflow-20260605-101500",
    });

    expect(prompt).toContain("single Pivan Kanban task-run session");
    expect(prompt).toContain("Follow AGENTS.md and the canonical Pivan task workflow");
    expect(prompt).toContain("Do not invent a separate Kanban workflow");
    expect(prompt).toContain("execute the existing checklist/plan end-to-end");
    expect(prompt).toContain("Session model: one Pi RPC session for this task");
    expect(prompt).toContain("Task-state path: /ws/epics/E0001-test/T0001-test");
    expect(prompt).toContain("Policy summary:");
    expect(prompt).toContain(
      "Safety gates: ordinary checked merge-triggered CI/CD follows selected HITL gates",
    );
    expect(prompt).toContain("Run contract:");
    expect(prompt).toContain("Execution semantics still come from this run contract");
    expect(prompt).toContain("No selected HITL gates means execute end-to-end when policy allows");
    expect(prompt).toContain("HITL gate selection:");
    expect(prompt).toContain("Selected HITL gates: none");
    expect(prompt).toContain("ordinary checked PR merge and its configured push-triggered CI/CD");
    expect(prompt).toContain(
      "including local-CI-sufficient routing where pending hosted checks are app-owned async hygiene",
    );
    expect(prompt).toContain(
      "manual production operations, GitHub branch-protection refusals, and explicit prohibitions remain gated",
    );
    expect(prompt).not.toContain("QA manual smoke gate: run required validation");
    expect(prompt).not.toContain("Review/PR gate: open or update the PR");
    expect(prompt).toContain(
      "Task-specific allowed actions: read task artifacts, update task handoff.",
    );
    expect(prompt).toContain("Task-specific forbidden actions: merge, deploy.");
    expect(prompt).not.toContain("Task-specific stop conditions: guardrail fails.");
    expect(prompt).not.toContain("Allowed actions: read task artifacts, update task handoff");
    expect(prompt).not.toContain("Forbidden actions: merge, deploy");
    expect(prompt).toContain("Read first — prompt-specific task-execution prereads:");
    expect(prompt).toContain("1. AGENTS.md");
    expect(prompt).toContain("/ws/epics/E0001-test/T0001-test/checklist.md");
    expect(prompt).toContain(".agents/skills/rh-task/SKILL.md");
    expect(prompt).toContain(".agents/skills/rh-task/task-state.md");
    expect(prompt).toContain("Read helper refs such as .agents/skills/rh-task/task-lifecycle.md");
    expect(prompt).toContain(".agents/skills/rh-gh-git/SKILL.md");
    expect(prompt).toContain(
      "only when that lifecycle, git/PR, close, or specialized subflow is invoked",
    );
    const scaffoldPrompt = readFileSync(
      "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
      "utf8",
    );
    for (const text of [prompt, scaffoldPrompt]) {
      expect(text).toContain("read compact core plus behavior-triggered sections");
      expect(text).toContain("anchors do not automatically limit reads");
      expect(text).toContain("Expand cross-cutting/uncertain scope conservatively");
      expect(text).toContain(
        "Preserve baseline skills, safety triggers and explicit existing task reads",
      );
      expect(text).not.toContain("docs/pivan-overview.md");
      expect(text).toContain("If this run will code or refactor");
      expect(text).toContain(
        "explicitly read .agents/skills/clean-code/SKILL.md with the read tool before the first implementation edit",
      );
      expect(text).toContain(
        "A genuinely docs-only, research-only, or bounded mechanical run does not require this read",
      );
    }
    expect(prompt).toContain("Run-contract execution notes");
    expect(prompt).toContain("do not ask the operator unless a real blocker/gate occurs");
    expect(prompt).toContain(
      "E0006 proposed/unapproved harness-improvement tasks cannot execute until approved",
    );
    expect(prompt).toContain("planning and analysis as implicit prerequisites of ticket creation");
    expect(prompt).toContain("not separate Kanban lanes");
    expect(prompt).toContain("Keep validation, CI, and log output bounded");
    expect(prompt).toContain(
      "save the full output under workspace-root `tmp/<epic-id>/<task-id>/`",
    );
    expect(prompt).toMatch(/finish implementation\/focused iteration/i);
    expect(prompt).toMatch(/Avoid.*repeating successful validation on unchanged content/);
    expect(prompt).toMatch(/one same-content retry.*only.*evidence-backed transient/);
    expect(prompt).toMatch(/Without overriding explicit gates/);
    expect(prompt).toContain("retain command/scenario, tested head, original logs");
    expect(prompt).toMatch(/Repair deterministic assertion\/build\/config failures/);
    expect(prompt).toContain("Stop unchanged rerun loops");
    expect(prompt).toContain("stop/escalate when no useful new evidence or safe path remains");
    expect(prompt).toMatch(
      /never waive sufficient final evidence or an explicit full-profile gate/,
    );
    expect(prompt).not.toContain("rerun final validation only if branch content changes");
    expect(prompt).toContain("80 lines and 220 columns");
    expect(prompt).toContain("For source changes, follow the active task/epic branch, PR");
    expect(prompt).toContain("pivan-harness task-source-setup /ws/epics/E0001-test/T0001-test");
    expect(prompt).toContain("creates root task-scratch source aliases");
    expect(prompt).toContain(
      "Use --repo <name> when the epic has multiple or ambiguous repositories",
    );
    expect(prompt).toContain("${PIVAN_SOURCE_WORKTREE}");
    expect(prompt).toContain("PIVAN_SOURCE_REPO_<N>_WORKTREE");
    expect(prompt).not.toContain(
      "pivan-harness task-worktree --repo pivan --task T0148-pi-rpc-scheduler-poc",
    );
    expect(prompt).toContain(
      "pivan-harness task-pr --repo <source-worktree> --task /ws/epics/E0001-test/T0001-test --title",
    );
    expect(prompt).toContain("without gh pr create --json");
    expect(prompt).toContain("gh pr view --json");
    expect(prompt).toContain("For E0007 GUI source changes");
    expect(prompt).toContain("record a valid screenshot path");
    expect(prompt).toContain("repeated screenshot failures are not completion evidence");
    expect(prompt).toContain("When automatic visual smoke captured screenshots");
    expect(prompt).toContain(
      'pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> --label "<scenario>" --screenshot <absolute-path>',
    );
    expect(prompt).toContain("Commit the generated .github/pr-assets/<task-id>/ files");
    expect(prompt).toContain("printed durable GitHub file-link Markdown");
    expect(prompt).toContain("github.com/.../blob/main/.github/pr-assets/...");
    expect(prompt).toContain("public/raw inline image rendering is not required");
    expect(prompt).toContain("Do not use generic local-only/no-upload-target fallback text");
    expect(prompt).not.toContain("One-session completion contract for E0007 repo-changing tasks");
    expect(prompt).not.toContain(
      "Run required focused validation, full validation, and the E0007 dev-app smoke",
    );
    expect(prompt).toContain("pivan-harness kanban-transition <task-path>");
    expect(prompt).toContain(
      "--phase implementation|qa|review-pr|runner-merge-pending|needs-operator|ci-failed|validation-failed|blocked|done",
    );
    expect(prompt).not.toContain("use 'scripts/kanban_session_transition.py'");
    expect(prompt).toContain("After opening/updating a task PR, promptly transition to Review/PR");
    expect(prompt).toContain("Review/PR lane movement is not itself a human gate");
    expect(prompt).toContain("Use `needs-operator` only when a selected HITL gate");
    expect(prompt).toContain("do not leave an open PR in Implementation except transiently");
    expect(prompt).toContain("Use QA when validation/smoke is the durable current state");
    expect(prompt).toContain("Do not add artificial QA churn for instantaneous local validation");
    expect(prompt).toContain("## Pivan task");
    expect(prompt).toContain("- Task: T0148 — pi-rpc-scheduler-poc");
    expect(prompt).toContain("Final operator-facing response:");
    expect(prompt).toContain("End the session with a `Terminal handoff` section");
    expect(prompt).toContain("must be `PR: <url>` when a PR exists");
    expect(prompt).toContain("Do not bury the PR URL inside prose");
    expect(prompt).toContain("must be `PR: N/A — <reason>`");
    expect(prompt).toContain("final task status/final state");
    expect(prompt).toContain("terminal verifier result");
    expect(prompt).toContain("worktree/branch cleanup state");
    expect(prompt).toContain("final task/Kanban state");
    expect(prompt).toContain("exact next action/gate");
    expect(prompt).toContain("Terminalization:");
    expect(prompt).toContain("Do not leave terminal states in Implementation");
    expect(prompt).toContain("pivan-harness kanban-terminal-state --soft-exit <task-path>");
    expect(prompt).not.toContain("python3 scripts/rh-kanban-terminal-state.py --soft-exit");
    expect(prompt).toContain("RESULT close-eligible");
    expect(prompt).toContain("RESULT needs-operator, failed, or blocked");
    expect(prompt).toContain("RESULT safe-to-continue");
    expect(prompt).toContain(
      "perform any allowed ordinary checked PR merge before terminal verifier close routing",
    );
    expect(prompt).toContain(
      "ordinary checked PR merge is not a protected-branch bypass/direct push",
    );
    expect(prompt).toContain("Never perform a manual deploy/release");
    expect(prompt).toContain(
      "allowed ordinary checked PR merge and its repository-configured push-triggered CI/CD",
    );
    expect(prompt).toContain(
      "registered task-linked remote CI is or will be handled by Pivan asynchronous hygiene",
    );
    expect(prompt).toContain(
      "Pending or unavailable hosted checks alone are app/runner-owned async hygiene",
    );
    expect(prompt).toContain(
      "transition to runner-merge-pending with concrete protection evidence",
    );
    expect(prompt).toContain("Use bounded one-shot GitHub metadata checks only when needed");
    expect(prompt).toContain("known failed required checks");
    expect(prompt).not.toContain("failed or pending checks");
    expect(prompt).not.toContain("do not stop at the old PR-open merge gate");
    expect(prompt).toContain("do not start another worker/session");
  });

  it("adds selected HITL gate instructions to the one-session prompt", () => {
    const prompt = buildSingleCardDispatcherPrompt({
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
      "pending hosted checks may be app-owned async hygiene when local-CI-sufficient policy applies",
    );
    expect(prompt).toContain("overrides safe auto-merge for this run");
    expect(prompt).toContain("Deploy/release gate: terminalize as needs-operator");
    expect(prompt).toContain("before a deployment-triggering merge or any deploy/release action");
    expect(prompt).toContain("do not mark the task Done or weaken false-Done prevention");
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
    expect(kanban.currentLane).toBe("Review/PR");
    expect(kanban.substate).toBe("Merge approval required");
    expect(kanban.pushback?.returnCriteria).toContain("Operator resolves the blocker");
  });

  it("prevents false Done terminalization while a PR is open or unmerged", () => {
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
    expect(kanban.scheduler?.runState).toBe("needs-operator");
    expect(kanban.currentLane).toBe("Review/PR");
    expect(kanban.substate).toBe("PR open");
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Open/unmerged PR prevents Done: Implementation validated, but PR #20 remains open and unmerged.",
    );
  });

  it("routes succeeded terminalization to Review/PR evidence-pending after safe auto-merge evidence", () => {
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
    expect(kanban.currentLane).toBe("Review/PR");
    expect(kanban.substate).toBe("Done evidence pending");
  });

  it("requires succeeded terminal handoff evidence to include a PR URL or explicit no-PR rationale", () => {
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
    ).toThrow(/GitHub PR URL or `PR: N\/A/);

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

  it("rejects finalizer-owned Done/Complete state for scheduler pre-final handoff", () => {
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
    ).toThrow(/Current lane: Review\/PR/);
  });

  it("keeps explicit human merge approval as an operator gate", () => {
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
    expect(kanban.scheduler?.runState).toBe("needs-operator");
    expect(kanban.substate).toBe("Merge approval required");
    expect(kanban.scheduler?.lastOutcome).toBe(
      "Merge approval required before Done: Validation passed, but explicit approval required before merge by task files.",
    );
  });

  it("keeps CI and validation failures out of Coding with specific terminal substates", () => {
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
      currentLane: "Review/PR",
      substate: "CI failed",
    });
    expect(JSON.parse(validationFailed.kanbanContent)).toMatchObject({
      currentLane: "Review/PR",
      substate: "Validation failed",
    });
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
