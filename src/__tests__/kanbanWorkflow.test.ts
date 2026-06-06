import { describe, expect, it } from "vitest";
import { makeTaskSummary } from "./factories";
import {
  buildKanbanStartWorkflowFiles,
  defaultStartWorkflowRequest,
  deriveStartWorkflowEligibility,
} from "../lib/kanbanWorkflow";

describe("kanbanWorkflow", () => {
  it("builds parser-compatible dispatcher-managed workflow metadata", () => {
    const task = makeTaskSummary({
      id: "T157",
      slug: "start-workflow",
      path: "/ws/epics/E0007/T157-start-workflow",
      statusText: "🟡 Not started",
      latestVersion: "v1",
    });
    const request = defaultStartWorkflowRequest(task, "Dispatcher-managed", "planning");

    const built = buildKanbanStartWorkflowFiles({
      task,
      metadata: null,
      existingKanbanContent: null,
      existingTraceContent: "← [checklist](checklist.md)\n\n# Trace — T157\n",
      request,
      timestamp: "2026-06-05 15:40",
    });

    expect(built.kanbanContent).toContain("**Type:** Dispatcher-managed");
    expect(built.kanbanContent).toContain("**Autonomy level:** A1");
    expect(built.kanbanContent).toContain("**Current lane:** Plan");
    expect(built.kanbanContent).toContain("**Run state:** idle");
    expect(built.kanbanContent).toContain("**Controller:** workflow-not-dispatched");
    expect(built.traceContent).toContain("### 2026-06-05 15:40 — Kanban start workflow");
    expect(built.traceContent).toContain(
      "Dispatcher-managed workflow initialized with recipe Planning / task-file setup",
    );
    expect(built.traceContent).toContain("no hidden Kanban board record was created");
  });

  it("preserves existing lane while switching to monitor mode", () => {
    const task = makeTaskSummary({ id: "T140", slug: "projection-board", latestVersion: "v1" });
    const request = defaultStartWorkflowRequest(task, "Monitor", "monitor");

    const built = buildKanbanStartWorkflowFiles({
      task,
      metadata: {
        modeType: "Hybrid",
        autonomyLevel: "A2",
        ownerSession: null,
        lastUpdated: null,
        currentLane: "QA",
        substate: "Ready",
        returnCount: 1,
        targetReturnLane: null,
        repos: [],
        baseBranch: null,
        featureBranch: null,
        pr: null,
        deployTarget: null,
        guardrails: [],
        handoffNextAction: null,
        handoffResumePrompt: null,
        handoffEvidence: null,
        transitions: [],
        pushback: null,
        scheduler: null,
        warnings: [],
      },
      existingKanbanContent: "# Kanban\n\n## Lane\n\n**Current lane:** QA\n",
      existingTraceContent: "# Trace\n",
      request,
      timestamp: "2026-06-05 15:41",
    });

    expect(built.kanbanContent).toContain("**Type:** Monitor");
    expect(built.kanbanContent).toContain("**Autonomy level:** A0");
    expect(built.kanbanContent).toContain("**Current lane:** QA");
    expect(built.kanbanContent).toContain("**Substate:** Monitoring");
  });

  it("builds measurement recipe with read-only CI/source inspection permissions", () => {
    const task = makeTaskSummary({
      id: "T161",
      slug: "ci-cargo-udeps-stabilization",
      latestVersion: "v1",
    });
    const request = defaultStartWorkflowRequest(task, "Dispatcher-managed", "measurement");
    const built = buildKanbanStartWorkflowFiles({
      task,
      metadata: null,
      existingKanbanContent: null,
      existingTraceContent: "# Trace\n",
      request,
      timestamp: "2026-06-06 23:40",
    });

    expect(request.recipeId).toBe("measurement");
    expect(built.kanbanContent).toContain("**Autonomy level:** A2");
    expect(built.kanbanContent).toContain("**Persona:** Analyst");
    expect(built.kanbanContent).toContain("**Current lane:** Analysis");
    expect(built.kanbanContent).toContain("inspect GitHub Actions runs");
    expect(built.traceContent).toContain("recipe Measurement / research");
  });

  it("blocks terminal or already locked tasks", () => {
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({ statusText: "✅ Done", latestVersion: "v1" }),
      ).eligible,
    ).toBe(false);
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🟡 Not started",
          latestVersion: "v1",
          lock: { owner: "someone", started: "2026-06-05T15:00:00Z" },
        }),
      ).reasons.join(" "),
    ).toContain("already locked");
  });
});
