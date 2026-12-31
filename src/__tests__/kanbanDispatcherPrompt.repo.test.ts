import { beforeEach, describe, expect, it, vi } from "vitest";
import { bundledPrompt } from "./fixtures/bundledPrompts";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import { parsePiTaskHandoff } from "../features/session-interaction/domain/piMarkdown";

vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));
const template = bundledPrompt("kanban-dispatcher");
const epicPath = "/fixture with spaces/epics/E9999-fixture";
const task = makeTaskSummary({
  id: "T1484",
  slug: "literal {{taskId}}",
  path: `${epicPath}/T1484-prompt's-controls`,
});

beforeEach(() => {
  vi.mocked(readBundledPromptTemplate).mockReset().mockResolvedValue(template);
});

describe("dispatcher prompt structure and routing", () => {
  it.each([
    undefined,
    null,
    { qaManualSmoke: true },
    { reviewPr: true },
    { deployRelease: true },
    { qaManualSmoke: true, reviewPr: true, deployRelease: true },
  ])("renders run facts and the saved gate selection %j", async (hitlGates) => {
    const input = { task, metadata: null, runId: "actual-asset-run", hitlGates };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(readBundledPromptTemplate).toHaveBeenCalledExactlyOnceWith("kanban-dispatcher");
    expect(prompt).toContain("literal {{taskId}}");
    expect(prompt).toContain(task.path);
    expect(prompt).toContain(input.runId);
    expect(prompt).toContain(`pivan-harness task-source-setup ${task.path}`);
    expect(prompt).toContain(`--task ${task.path}`);
    for (const [key, label] of [
      ["qaManualSmoke", "QA manual smoke gate:"],
      ["reviewPr", "Review/PR gate:"],
      ["deployRelease", "Deploy/release gate:"],
    ] as const) {
      expect(prompt.includes(label)).toBe(Boolean(hitlGates?.[key]));
    }
  });

  it("adds only the starter line to an app-started worker's prompt", async () => {
    const input = { task, metadata: null, runId: "starter", hitlGates: null };
    const plain = await renderWorkspaceSingleCardDispatcherPrompt(input);
    const started = await renderWorkspaceSingleCardDispatcherPrompt({
      ...input,
      startedBy: { sessionId: "duty-rpc", duty: true },
    });
    const added = started.split("\n").filter((line) => !plain.split("\n").includes(line));
    expect(added).toEqual([expect.stringMatching(/^Started by: Duty session duty-rpc,/)]);
    expect(started.replace(`\n${added[0]}`, "")).toBe(plain);
  });

  it("renders saved task prohibitions and stop conditions in the policy summary", async () => {
    const metadata = makeKanbanMetadata({
      autonomyLevel: "A2",
      allowedActions: ["diagnose"],
      forbiddenActions: ["merge", "manual deployment"],
      stopConditions: ["hosted-ci required", "operator pause"],
    });
    for (const saved of [metadata, undefined]) {
      const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task,
        metadata: saved,
        runId: "controls",
        hitlGates: null,
      });
      expect(prompt).toContain("Selected HITL gates: none");
      if (saved) {
        expect(prompt).toContain("autonomy A2");
        expect(prompt).toContain("Task-specific allowed actions: diagnose.");
        expect(prompt).toContain("Task-specific forbidden actions: merge, manual deployment.");
        expect(prompt).toContain("hosted-ci required; operator pause");
      } else {
        expect(prompt).toContain("autonomy A3");
        expect(prompt).toContain("No task-specific policy exceptions");
      }
    }
  });

  it("projects the saved run facts and the handoff example through their consumers", async () => {
    const runId = "fixture/independent-run-id";
    const forbiddenAction = "fixture-forbidden-action";
    const stopCondition = "fixture-stop-condition";
    const metadata = makeKanbanMetadata({
      forbiddenActions: [forbiddenAction],
      stopConditions: [stopCondition],
    });
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata,
      runId,
      hitlGates: { reviewPr: true },
    });
    const invariants = [
      [
        runId,
        "The operator and dispatcher cannot distinguish this run from another run of the same ticket",
      ],
      [task.path, "File and CLI actions lose their exact task target"],
      [`${task.path}/plan.md`, "The worker is not told where to find task intent and rationale"],
      [`${task.path}/tech-spec.md`, "The worker can execute without the task-specific contract"],
      [`${epicPath}/epic.md`, "The worker is not given the exact epic policy path"],
      [
        `${epicPath}/repos.json`,
        "The worker is not given the exact repository and CI settings path",
      ],
      [
        "do not list the epic folder",
        "Duty cannot identify new prompts for the post-release check",
      ],
      [forbiddenAction, "The worker loses a saved action prohibition"],
      [stopCondition, "The worker loses a saved stop gate"],
      ["Review/PR gate:", "The worker may merge without the selected review gate"],
    ] as const;
    for (const [value, failure] of invariants) expect(prompt, failure).toContain(value);
    expect(prompt).not.toMatch(
      /{{\s*(?:runId|taskPath|epicPath|policySummary|hitlGateSummary)\s*}}/,
    );

    const heading = prompt.match(/`(## [^`\n]*<!-- pivan-task-handoff:[^`\n]* -->)`/)?.[1] ?? "";
    const marker = prompt.match(/`(<!-- pivan-needs-you[^`\n]* -->)`/)?.[1] ?? "";
    const summary = ["fixture summary", `> ${marker}`, "~~~md", marker, "~~~"];
    const lines = [heading, ...summary, marker, "fixture action", "## Outside"];
    expect(
      parsePiTaskHandoff(lines, 0),
      "The completed handoff starts open and the marker separates the operator action",
    ).toMatchObject({
      defaultOpen: true,
      text: summary.join("\n"),
      needsYou: "fixture action",
      nextLine: lines.length - 1,
    });
  });

  it("rejects missing and unknown dynamic keys without fallback", async () => {
    for (const [content, error] of [
      [template.content.replace("{{policySummary}}", ""), /required placeholder/],
      [template.content.replace("{{runId}}", "{{taskId}}"), /required placeholder.*runId/i],
      [`${template.content}\n{{unknown}}`, /unknown placeholder/],
    ] as const) {
      vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({ ...template, content });
      await expect(
        renderWorkspaceSingleCardDispatcherPrompt({ task, metadata: null, runId: "invalid" }),
      ).rejects.toThrow(error);
    }
    vi.mocked(readBundledPromptTemplate).mockRejectedValueOnce(
      new Error("native corpus unavailable"),
    );
    await expect(
      renderWorkspaceSingleCardDispatcherPrompt({ task, metadata: null, runId: "no-fallback" }),
    ).rejects.toThrow("native corpus unavailable");
  });
});
