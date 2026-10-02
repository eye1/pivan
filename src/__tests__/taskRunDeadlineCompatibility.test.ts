import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import legacy from "./fixtures/task-run-legacy.json";
import { makeTaskSummary } from "./factories/index";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { updateKanbanSchedulerSessionCostContent } from "../features/kanban/model/kanbanMetadataWriter";
import {
  buildMissingSessionReconciliationRequest,
  deriveKanbanSessionTraceability,
} from "../features/kanban/model/kanbanScheduler";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";

vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
afterEach(() => vi.useRealTimers());

function input(deadline: unknown) {
  return JSON.stringify({ ...legacy, scheduler: { ...legacy.scheduler, deadline } });
}

function parsed(deadline: unknown) {
  const metadata = parseKanbanJsonContent(input(deadline));
  expect(metadata).not.toBeNull();
  return metadata!;
}

const legacyValues = [
  undefined,
  null,
  "2000-01-01T00:00:00Z",
  "2099-01-01T00:00:00Z",
  "invalid",
  42,
  { invalid: true },
];

describe("inert task deadline compatibility", () => {
  it.each(legacyValues)(
    "reads and normally writes legacy value %j without a task clock",
    (deadline) => {
      const metadata = parsed(deadline);
      expect(metadata.scheduler).not.toHaveProperty("deadline");
      expect(metadata.scheduler?.runState).toBe("timeout");
      expect(metadata.hitlGates?.reviewPr).toBe(true);
      expect(metadata.historicalExecutionEvidence).toEqual(legacy.historicalExecutionEvidence);
      const output = JSON.parse(stringifyKanbanMetadata(metadata));
      expect(output.scheduler).not.toHaveProperty("deadline");
      expect(output.scheduler.lastOutcome).toBe("Historical timeout");
      const costOutput = JSON.parse(
        updateKanbanSchedulerSessionCostContent({
          existingKanbanContent: input(deadline),
          cost: 0.2,
          runId: "legacy-run",
          rpcSessionId: "rpc-legacy",
        }),
      );
      expect(costOutput.scheduler).not.toHaveProperty("deadline");
      expect(costOutput.scheduler.sessionCostUsd).toBe(0.2);
      expect(costOutput.historicalExecutionEvidence).toEqual(legacy.historicalExecutionEvidence);
    },
  );

  it("still rejects malformed current timestamps and unknown fields", () => {
    for (const patch of [{ started: "bad" }, { lastHeartbeat: "bad" }, { newUnknownClock: 42 }]) {
      expect(
        parseKanbanJsonContent(
          JSON.stringify({ ...legacy, scheduler: { ...legacy.scheduler, ...patch } }),
        ),
      ).toBeNull();
    }
  });

  it("preserves explicit recovery and live runs across the former cutoff", () => {
    vi.useFakeTimers();
    const metadata = parsed("2026-09-20T09:30:00Z");
    const task = makeTaskSummary({ kanban: metadata, statusText: "🟡 In progress" });
    expect(
      deriveKanbanSessionTraceability(task, [], { localSessionPath: "/fixture/session.jsonl" })
        .resumeAvailable,
    ).toBe(true);
    expect(
      buildMissingSessionReconciliationRequest({ task, timestamp: "2026-09-20T09:20:00Z" }),
    ).toBeNull();
    expect(metadata.scheduler?.runState).toBe("timeout"); // Reading never restarts a historical run.
    metadata.scheduler!.runState = "running";
    for (const now of ["2026-09-20T09:20:00Z", "2026-09-20T10:31:00Z", "2099-01-01T00:00:00Z"]) {
      vi.setSystemTime(new Date(now));
      const live = deriveKanbanSessionTraceability(task, [7]);
      expect(live.liveLinkedSession).toBe(true);
      expect(live.resumeAvailable).toBe(false);
      expect(metadata.scheduler?.runState).toBe("running");
      expect(
        deriveKanbanSessionTraceability(task, [], { localSessionPath: "/fixture/session.jsonl" })
          .resumeAvailable,
      ).toBe(true);
      const interruption = buildMissingSessionReconciliationRequest({ task, timestamp: now });
      expect(interruption?.runState).toBe("needs-operator");
      expect(interruption).not.toHaveProperty("deadline");
      expect(interruption?.lastOutcome).toContain("not live");
    }
  });

  it.each([false, true])(
    "renders current and stale scaffold templates preserving customization (legacy=%s)",
    async (stale) => {
      let content = readFileSync(
        "src-tauri/workspace-scaffold/.agents/prompts/kanban-dispatcher.md",
        "utf8",
      );
      if (stale) content += "\nDeadline: {{deadline}}\n";
      content += "\nCustom review convention: inspect adjacent surfaces.\n";
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValue({
        id: "kanban-dispatcher",
        path: "/fixture/template.md",
        relativePath: ".agents/prompts/kanban-dispatcher.md",
        content,
      });
      const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task: makeTaskSummary(),
        metadata: parsed(null),
        runId: "new-run",
      });
      // Task-run cutoff stays removed; a caller deadline for one CI invocation is distinct.
      expect(prompt).not.toMatch(/^Deadline:|task-run deadline|{{|}}/im);
      const recoveryLine = (text: string) =>
        text.split("\n").find((line) => line.startsWith("- Before expensive local validation"));
      // Detailed recovery is read at its owner for both current and customized
      // templates; assertions still prove every previously inline obligation.
      expect(recoveryLine(prompt)).toContain("rh-task → Bounded local validation recovery");
      expect(recoveryLine(prompt)).toContain("read its isolated focused-check/recovery section");
      const recovery = readFileSync(
        "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md",
        "utf8",
      );
      expect(recovery).toContain(
        "3 corrective attempts or 3600 seconds are advisory reassessment checkpoints",
      );
      expect(recovery).toContain("every subsequent continuation");
      expect(recovery).toContain("legacy saved budgets remain binding");
      expect(recovery).toContain("older worker keeps its installed profile and saved gates");
      expect(recovery).not.toContain("Use a compatible verified checker");
      expect(recoveryLine(prompt)).toContain("Interrupted checks are incomplete");
      expect(recovery).toContain("interruption truth");
      expect(recovery).toContain("no credible bounded next action, genuinely stuck work");
      expect(recovery).not.toContain("at most 3 corrective attempts");
      expect(prompt).toContain("Historical schema/journal artifacts are read-only");
      expect(prompt).not.toContain("pivan-harness checklist update");
      expect(prompt).not.toContain("pivan-harness task-state checkpoint");
      expect(prompt).toContain("narrower task restrictions");
      expect(prompt).toContain(
        "Authorized bounded local diagnosis/repair above may continue before delivery",
      );
      expect(prompt).toContain("Never skip/quarantine tests, weaken assertions");
      expect(prompt).not.toContain("stop for repeated, ambiguous or safety-sensitive failures");
      expect(prompt).toContain("Custom review convention: inspect adjacent surfaces.");
      expect(prompt).toContain("Selected HITL gates");
      expect(prompt).toContain("read compact core plus behavior-triggered sections");
      expect(prompt).toContain(
        "Preserve baseline skills, safety triggers and explicit existing task reads",
      );
      expect(prompt).toContain("anchors do not automatically limit reads");
    },
  );

  it("refuses ambiguous customized deadline policy rather than silently deleting it", async () => {
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValue({
      id: "kanban-dispatcher",
      path: "/fixture/template.md",
      relativePath: ".agents/prompts/kanban-dispatcher.md",
      content: "Custom instruction: stop at {{deadline}} and preserve unrelated review policy.",
    });
    await expect(
      renderWorkspaceSingleCardDispatcherPrompt({
        task: makeTaskSummary(),
        metadata: null,
        runId: "new-run",
      }),
    ).rejects.toThrow("explicit workspace template alignment");
  });
});
