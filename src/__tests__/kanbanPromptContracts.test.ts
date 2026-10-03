import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import { makeWorkspacePromptTemplate } from "./factories/promptTemplate";

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async (id) => makeWorkspacePromptTemplate(id)),
}));

async function prompt(hitlGates = { qaManualSmoke: false, reviewPr: false, deployRelease: false }) {
  return renderWorkspaceSingleCardDispatcherPrompt({
    task: makeTaskSummary({
      id: "T1071",
      slug: "remove-test-only-frontend-code",
      path: "/ws/epics/E0005-pivan/T1071-cleanup",
    }),
    metadata: makeKanbanMetadata({
      schemaVersion: 3,
      localValidation: { version: 2, legacyFailure: null, requirements: [], observations: [] },
      autonomyLevel: "A3",
      allowedActions: ["read task artifacts"],
      forbiddenActions: ["deploy"],
      stopConditions: ["guardrail fails"],
    }),
    runId: "workflow-1071",
    hitlGates,
  });
}

describe("workspace dispatcher contracts", () => {
  it("renders identity, canonical prereads, metadata policy and a single end-to-end session", async () => {
    const text = await prompt();
    for (const phrase of [
      "single Pivan Kanban task-run session",
      "Do not invent a separate Kanban workflow",
      "execute the existing checklist/plan end-to-end",
      "Session model: one Pi RPC session",
      "Task-state path: /ws/epics/E0005-pivan/T1071-cleanup",
      "Run ID: workflow-1071",
      "Task-specific allowed actions: read task artifacts.",
      "Task-specific forbidden actions: deploy.",
      "AGENTS.md",
      "/checklist.md",
      "open plan.md in that task folder for referenced rationale/constraints",
      "/tech-spec.md when applicable",
      "Spec-absent legacy/exempt tasks use checklist/plan/trace",
      "Explicit existing packet prerequisites remain binding",
      "Latest relevant",
      "/trace.md",
      "/kanban.json",
      ".agents/skills/rh-task/SKILL.md",
      ".agents/skills/rh-task/task-state.md",
      "read compact core plus behavior-triggered sections",
      "anchors do not automatically limit reads",
      "Expand cross-cutting/uncertain scope conservatively",
      "Preserve baseline skills, safety triggers and explicit existing task reads",
      "explicitly read .agents/skills/clean-code/SKILL.md with the read tool before the first implementation edit",
      "planning and analysis as implicit prerequisites of ticket creation",
      "not separate Kanban lanes",
    ])
      expect(text).toContain(phrase);
    expect(text).not.toContain("Task-specific stop conditions: guardrail fails.");
    expect(text).not.toMatch(/^Deadline:|task-run deadline/im);
    expect(text).not.toContain("{{");
  });

  it("preserves local validation, no hosted polling, setup and coupled checkpoint contracts", async () => {
    const text = await prompt();
    for (const phrase of [
      "Keep validation, CI, and log output bounded",
      "save full output under workspace-root tmp/<epic-id>/<task-id>/",
      "command result, artifact path, and bounded excerpt",
      "fetch and merge current origin/main",
      "choose the synchronized validation route",
      "save the exact pre-sync origin/main SHA",
      "scripts/local_ci_targeted.py --plan --sync-from",
      "scripts/local-full-ci.sh --targeted-final --sync-from",
      "Unknown owners/refused selections require the stronger final profile",
      "arbitrary focused argv never qualifies this route",
      "docs/targeted-local-ci.md",
      "Eligible ordinary narrow source/docs changes may use targeted local commands plus a task-linked hosted CI PR",
      "Local-full-required cases still run the required affected-domain/full profile on that synchronized head",
      "Avoid pre-sync final runs",
      "outer tool deadline (3600 seconds for Pivan full CI)",
      "read the repository's synchronized validation routing matrix",
      "read its isolated focused-check/recovery section",
      "rh-task → Bounded local validation recovery",
      "Never skip/quarantine tests, weaken assertions",
      "Failed local validation blocks delivery, not authorized bounded diagnosis/repair",
      "pending/unavailable hosted checks remain pending async hygiene",
      "known hosted/local failures block delivery",
      "absent task-linked hosted coverage is a blocker for the targeted route",
      "Do not run sleep/watch/repeated GitHub polling loops",
      "registered task-linked remote CI",
      "Forbidden examples include loops that repeatedly run `gh pr view`, `gh pr checks`, or query `statusCheckRollup` with `sleep`",
      "solely to wait for hosted checks",
      "Pending or unavailable hosted checks alone are app/runner-owned async hygiene",
      "GitHub branch protection refuses the merge solely because required hosted checks are pending",
      "runner-merge-pending with concrete protection evidence",
      "do not spin a Pi wait loop or claim success from pending/unavailable checks",
      "known failed required checks/guardrails",
      "deploy/release gates",
      "unclear scope",
      "unregistered pending evidence",
      "Preserve hard task/epic policy gates",
      "pivan-harness task-source-setup /ws/epics/E0005-pivan/T1071-cleanup",
      "creates root task-scratch source aliases",
      "Use --repo <name> when the epic has multiple or ambiguous repositories",
      "PIVAN_SOURCE_REPO_<N>_WORKTREE",
      "pivan-harness task-state update",
      "Routine bookkeeping needs no caller token/candidate",
      "safe exact-bound interrupted saves recover internally",
      "Missing update capability retains installed-compatible checkpoint guidance",
      "pivan-harness task-state checkpoint",
      "--expected <token>",
      "Explicitly declare/reaffirm the phase",
      "script-owned",
      "pivan-harness task-evidence record",
      "worker-report, never native proof",
      "helper-execution",
      "legitimate Resume/session replacement alone never requires rerunning historical applicable checks",
      "focused green cannot replace either",
      "journal1 codecs preserve history but cannot execute checks",
      "pivan-harness task-delivery assess",
      "closed plus pending/unavailable acknowledgment is not a failed or reopened task",
      "successor launch still requires original native approval",
    ])
      expect(text).toContain(phrase);
  });

  it("retains routed recovery obligations at their authoritative owners", async () => {
    const text = await prompt();
    const skill = readFileSync(
      "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md",
      "utf8",
    );
    const runbook = readFileSync("docs/agent-task-workflow.md", "utf8");
    expect(text).toContain("rh-task → Bounded local validation recovery");
    for (const requirement of [
      "3 corrective attempts or 3600 seconds are advisory reassessment checkpoints",
      "Explicit hard limits",
      "legacy saved budgets remain binding",
      "The agent owns bounded repair judgment",
      "There is no retry-permission ledger",
      "interrupted run is incomplete",
      "task-evidence",
      "task-delivery",
      "no progress",
      "Never skip/quarantine tests, weaken assertions",
      "Failed local validation blocks delivery",
    ])
      expect(skill).toContain(requirement);
    for (const requirement of [
      "VITEST_MAX_WORKERS=2 npm run ci:local-full",
      "An interrupted run is **incomplete**",
      "failed/incomplete final-validation observation",
      "tool-selection proof",
      "excepted/waived",
      "never passed",
    ])
      expect(runbook).toContain(requirement);
    for (const owner of [text, skill, runbook]) {
      expect(owner).not.toContain("local_validation_recovery.py");
      expect(owner).not.toContain("recovery-guard.sh");
      expect(owner).not.toContain("recovery.json");
      expect(owner).not.toContain("read-only checker semantics");
    }
    expect(text).toContain("The agent owns bounded repair judgment");
    expect(text).toContain("task-evidence for command outcomes");
    expect(text).toContain("task-delivery for publication/merge/close gates");
  });

  it.each([1, 2, 3] as const)(
    "routes historical schema/journal profile %s without execution directives",
    async (schemaVersion) => {
      const text = await renderWorkspaceSingleCardDispatcherPrompt({
        task: makeTaskSummary(),
        metadata: makeKanbanMetadata({
          schemaVersion,
          localValidation:
            schemaVersion === 1
              ? undefined
              : { version: 1, legacyFailure: null, requirements: [], observations: [] },
        }),
        runId: "historical-fixture",
      });
      expect(text).toContain("Historical schema/journal artifacts are read-only");
      expect(text).toContain("its installed profile and saved gates remain binding");
      expect(text).not.toContain("pivan-harness checklist update");
      expect(text).not.toContain("pivan-harness task-state checkpoint");
      expect(text).not.toContain("pivan-harness task-evidence record");
      expect(text).not.toContain("task-finalize --close-authorized assesses");
    },
  );

  it("never prescribes retired recovery engines or a succeeded-worker close ritual", async () => {
    const text = await prompt();
    for (const retired of [
      "pivan-harness task-check",
      "pivan-harness task-recover",
      "taskRecover:",
      "--supersedes-legacy",
      "--cancel-smoke",
      "scheduler runState succeeded",
    ]) {
      expect(text).not.toContain(retired);
    }
  });

  it.each([false, true])(
    "orders early smoke before final CI without waiving gates (HITL=%s)",
    async (selected) => {
      const text = await prompt({
        qaManualSmoke: selected,
        reviewPr: selected,
        deployRelease: selected,
      });
      const readiness = text.slice(
        text.indexOf("- Before expensive local validation"),
        text.indexOf("- Do not run sleep/watch"),
      );
      const steps = [
        "focused iteration and relevant disposable smoke rehearsal",
        "Diagnose an early smoke failure",
        "Stabilize source and smoke drivers",
        "fetch and merge current origin/main",
        "choose the synchronized validation route",
        "Local-full-required cases still run the required affected-domain/full profile",
        "Run final applicable smoke on the synchronized delivered source before publication",
      ];
      let previous = -1;
      for (const step of steps) {
        const position = readiness.indexOf(step);
        expect(position, step).toBeGreaterThan(previous);
        previous = position;
      }
      for (const invariant of [
        "never rehearse against the live operator workspace",
        "rehearsal never replaces that gate",
        "A final smoke failure still blocks delivery",
        "source repairs require fresh applicable validation and smoke",
        "Integration changes, changed validation inputs, failed/interrupted checks and saved native requirements",
        "Unchanged HEAD alone is insufficient",
        "dirty/untracked content, environment and validation requirements",
        "missing native receipts or explicit rerun requirements",
        "No result cache or exactly-one-run promise",
      ])
        expect(readiness).toContain(invariant);
      expect(text).toContain("Preserve hard task/epic policy gates");
      expect(text).toContain(
        selected ? "Review/PR gate: open or update the PR" : "Selected HITL gates: none",
      );
    },
  );

  it("preserves source worktree evidence through terminal verification and finalization", async () => {
    const text = await prompt();
    for (const phrase of [
      "keep the recorded source worktree and the task-scratch `source-worktrees/<repo>` alias present",
      "until `pivan-harness kanban-terminal-state` and `pivan-harness task-finalize` have consumed local delivery evidence",
      "Do not delete, remove, or rewrite the recorded source worktree/alias before terminal verifier/finalizer succeeds",
      "if a gate remains, preserve the source evidence or record a concrete keep reason",
      "After finalizer success, clean up the source worktree/branch through approved helpers",
      "applies only to recorded source repositories/local evidence, not genuinely no-source tasks",
      "repository docs changes with recorded evidence still retain it",
      "including whether any recorded source worktree/alias was preserved through terminal verifier/finalizer before cleanup or kept with a reason",
      "keep the recorded source worktree and task-scratch source alias inspectable through terminal verifier/finalizer",
      "After finalizer success, clean it up through approved helpers",
    ])
      expect(text).toContain(phrase);
  });

  it("preserves smoke analysis, PR backlinks and truthful terminalization", async () => {
    const text = await prompt();
    for (const phrase of [
      "pivan-harness task-pr --repo <source-worktree> --task /ws/epics/E0005-pivan/T1071-cleanup",
      "scripts/pr_smoke_assets.sh --task <TNNNN>",
      "inspects/reads the captured screenshot/PNG",
      "records a concise visual analysis",
      "what visible UI state the screenshot shows",
      "why it passes or fails",
      "A screenshot path, local file, or PR asset link alone is incomplete",
      "Screenshot: not applicable — <reason>",
      "capture failures still require helper diagnostics",
      "## Pivan task\n\n- Task: T1071 — remove-test-only-frontend-code",
      "- Checklist: /ws/epics/E0005-pivan/T1071-cleanup/checklist.md",
      "must be `PR: <url>` when a PR exists",
      "Do not bury the PR URL inside prose",
      "must be `PR: N/A — <reason>`",
      "terminal verifier result",
      "worktree/branch cleanup state",
      "final task/Kanban state",
      "exact next action/gate",
      "Do not leave terminal states in Implementation",
      "do not start another worker/session",
      "perform any allowed ordinary checked PR merge before terminal verifier close routing",
      "pivan-harness kanban-terminal-state --soft-exit",
      "RESULT close-eligible",
      "RESULT needs-operator, failed, or blocked",
      "RESULT safe-to-continue",
      "pivan-harness task-finalize",
      "Never perform a manual deploy/release",
      "Never push directly to protected branches",
      "never pre-mark Done",
    ])
      expect(text).toContain(phrase);
  });

  it("allows checked merge with no selected gates but retains production/protection stops", async () => {
    const text = await prompt();
    expect(text).toContain("Selected HITL gates: none");
    expect(text).toContain("ordinary checked PR merge and its configured push-triggered CI/CD");
    expect(text).toContain(
      "manual production operations, GitHub branch-protection refusals, and explicit prohibitions remain gated",
    );
    expect(text).not.toContain("QA manual smoke gate: run required validation");
    expect(text).not.toContain("Review/PR gate: open or update the PR");
  });

  it("preserves all selected gates independently of safe auto-merge", async () => {
    const text = await prompt({ qaManualSmoke: true, reviewPr: true, deployRelease: true });
    for (const phrase of [
      "QA manual smoke gate: run required validation and agent/app smoke first",
      "terminalize as needs-operator before Review/PR",
      "Review/PR gate: open or update the PR, capture bounded one-shot PR/check metadata",
      "Do not wait/poll solely for hosted remote CI",
      "overrides safe auto-merge for this run",
      "Deploy/release gate: terminalize as needs-operator",
      "before a deployment-triggering merge or any deploy/release action",
      "do not mark the task Done or weaken false-Done prevention",
    ])
      expect(text).toContain(phrase);
  });
});
