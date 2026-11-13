import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bundledPrompt } from "./fixtures/bundledPrompts";
import {
  renderSingleCardDispatcherPrompt,
  renderWorkspaceSingleCardDispatcherPrompt,
} from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";

// Structural and routing contracts for the dispatcher prompt (T1736): sections,
// rendered run facts, gate summaries, routes to owning skills and fail-closed
// rendering. Policy wording lives in the skills and is not pinned here.
vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
const template = bundledPrompt("kanban-dispatcher");
const skills = "src-tauri/harness-skills/.agents/skills";
const sections = [
  "## 1. Run and controls",
  "## 2. Read and start",
  "## 3. Execute and persist",
  "## 4. Validate, smoke and deliver",
  "## 5. Stopping and reporting",
  "## 6. Completion",
];
const task = makeTaskSummary({
  id: "T1484",
  slug: "literal {{taskId}}",
  path: "/fixture with spaces/epics/E9999-fixture/T1484-prompt's-controls",
});

beforeEach(() => {
  vi.mocked(readWorkspacePromptTemplate).mockReset().mockResolvedValue(template);
});

function slug(heading: string) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, "")
    .replace(/\s/g, "-");
}

describe("dispatcher prompt structure and routing", () => {
  it.each([
    undefined,
    null,
    { qaManualSmoke: true },
    { reviewPr: true },
    { deployRelease: true },
    { qaManualSmoke: true, reviewPr: true, deployRelease: true },
  ])("renders sections, run facts and gate summary with gates %j", async (hitlGates) => {
    const input = { task, metadata: null, runId: "actual-asset-run", hitlGates };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(template, input)).toBe(prompt);
    expect(readWorkspacePromptTemplate).toHaveBeenCalledExactlyOnceWith("kanban-dispatcher");
    expect(prompt.match(/^## [1-6]\. .+$/gm)).toEqual(sections);
    expect(prompt).toContain("literal {{taskId}}"); // substituted data is never rendered again
    expect(prompt).toContain(task.path);
    expect(prompt).toContain("Run ID: actual-asset-run");
    expect(prompt).toContain(`pivan-harness task-source-setup ${task.path}`);
    expect(prompt).toContain(`--task ${task.path}`);
    expect(prompt).toContain("pivan-harness kanban-transition <task-path> --phase");
    expect(prompt).toContain("pivan-harness pr-smoke-assets --source-worktree");
    expect(prompt).toContain("pivan-harness kanban-terminal-state --soft-exit");
    expect(prompt).toContain("## Pivan task");
    for (const [key, label] of [
      ["qaManualSmoke", "QA manual smoke gate:"],
      ["reviewPr", "Review/PR gate:"],
      ["deployRelease", "Deploy/release gate:"],
    ] as const) {
      expect(prompt.includes(label)).toBe(Boolean(hitlGates?.[key]));
    }
  });

  it("routes policy to the owning skill sections, which exist", () => {
    const prompt = renderSingleCardDispatcherPrompt(template, { task, metadata: null, runId: "r" });
    const routes: [string, string, string][] = [
      ["rh-task", "SKILL.md", "Unified run contract"],
      ["rh-task", "SKILL.md", "Material scope changes"],
      ["rh-task", "SKILL.md", "Diagnosis and bounded necessary repair"],
      ["rh-task", "SKILL.md", "Delivery before agent completion"],
      ["rh-task", "SKILL.md", "Scheduler-owned worktree disposal"],
      ["delivery-engineering", "SKILL.md", "Early smoke and stable-head validation"],
      ["smoke-testing", "SKILL.md", "Recording screenshot evidence"],
      ["rh-task", "task-lifecycle.md", "Close ceremony"],
    ];
    for (const [skill, file, section] of routes) {
      expect(prompt).toContain(section);
      const headings = [
        ...readFileSync(`${skills}/${skill}/${file}`, "utf8").matchAll(/^#{2,6} (.+)$/gm),
      ].map(([, heading]) => slug(heading));
      expect(
        headings.some((heading) => heading.startsWith(slug(section))),
        `${skill}/${file} → ${section}`,
      ).toBe(true);
    }
    for (const skill of ["clean-code", "bash-cli", "rh-gh-git", "smoke-testing"]) {
      expect(prompt).toContain(`\`${skill}\``);
    }
  });

  it("keeps the continuation and terminal-handoff contract", () => {
    const prompt = renderSingleCardDispatcherPrompt(template, { task, metadata: null, runId: "r" });
    expect(prompt.indexOf("already started")).toBeLessThan(prompt.indexOf(sections[0]));
    expect(prompt).toContain('never ask the operator to say "Continue"');
    expect(prompt).toContain("`Terminal handoff`");
    expect(prompt).toContain("`PR: <url>`");
    expect(prompt).toContain("`PR: N/A — <concrete reason>`");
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

  it("keeps worker controls static in the real asset and routes separate starts to their owners", () => {
    const section = template.content
      .split("### Existing worker and operator-directed starts\n")[1]
      .split("\n## 2.")[0];
    expect(section).not.toContain("{{");
    expect(section).toContain("`rh-task/SKILL.md` → Unified run contract");
    expect(section).toContain("pivan-harness task-start --help");
    expect(section).toContain("--operator-message latest");
    expect(section).toContain("--approve-chain");
    expect(section).toContain("--revoke");
  });

  it("rejects missing/unknown dynamic keys and obsolete active constraints without fallback", async () => {
    for (const [content, error] of [
      [template.content.replace("{{policySummary}}", ""), /required placeholder/],
      [`${template.content}\n{{unknown}}`, /unknown placeholder/],
      [`${template.content}\nDeadline: enforce a wall clock`, /obsolete deadline/],
    ] as const) {
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({ ...template, content });
      await expect(
        renderWorkspaceSingleCardDispatcherPrompt({ task, metadata: null, runId: "invalid" }),
      ).rejects.toThrow(error);
    }
    vi.mocked(readWorkspacePromptTemplate).mockRejectedValueOnce(
      new Error("native corpus unavailable"),
    );
    await expect(
      renderWorkspaceSingleCardDispatcherPrompt({ task, metadata: null, runId: "no-fallback" }),
    ).rejects.toThrow("native corpus unavailable");
  });
});
