import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bundledPrompt } from "./fixtures/bundledPrompts";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";

vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));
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
  vi.mocked(readBundledPromptTemplate).mockReset().mockResolvedValue(template);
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
    expect(readBundledPromptTemplate).toHaveBeenCalledExactlyOnceWith("kanban-dispatcher");
    expect(prompt.match(/^## [1-6]\. .+$/gm)).toEqual(sections);
    expect(prompt).toContain("literal {{taskId}}");
    expect(prompt).toContain(task.path);
    expect(prompt).toContain("Run ID: actual-asset-run");
    expect(prompt).toContain(`pivan-harness task-source-setup ${task.path}`);
    expect(prompt).toContain(`--task ${task.path}`);
    expect(prompt).toContain("pivan-harness kanban-transition <task-path> --phase");
    expect(prompt).toContain("pivan-harness smoke-evidence --source-worktree");
    expect(prompt).not.toContain("kanban-terminal-state");
    expect(prompt).toContain("Write the title and body in the format of `gh-git`");
    expect(prompt).toContain(`End the body with this line:\n\nTask: ${task.id} — ${task.slug}`);
    expect(prompt).not.toMatch(/## Pivan task|- Checklist:|- Task folder:/);
    for (const [key, label] of [
      ["qaManualSmoke", "QA manual smoke gate:"],
      ["reviewPr", "Review/PR gate:"],
      ["deployRelease", "Deploy/release gate:"],
    ] as const) {
      expect(prompt.includes(label)).toBe(Boolean(hitlGates?.[key]));
    }
  });

  it("routes policy to the owning skill sections, which exist", async () => {
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata: null,
      runId: "r",
    });
    const routes: [string, string, string][] = [
      ["task", "SKILL.md", "Unified run contract"],
      ["task", "SKILL.md", "Material scope changes"],
      ["task", "SKILL.md", "Diagnosis and bounded necessary repair"],
      ["task", "SKILL.md", "Delivery before agent completion"],
      ["task", "SKILL.md", "Scheduler-owned worktree disposal"],
      ["delivery-engineering", "SKILL.md", "Early smoke and stable-head validation"],
      ["smoke-testing", "SKILL.md", "Recording screenshot evidence"],
      ["task", "task-lifecycle.md", "Close ceremony"],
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
    for (const skill of ["clean-code", "bash-cli", "gh-git", "smoke-testing", "ui-design"]) {
      expect(prompt).toContain(`\`${skill}\``);
    }
    expect(prompt).toMatch(/For UI work, read `ui-design` plus the repository's own UI guidance/);
  });

  it("delivers one visible unfinished reply and retains terminal handoffs without changing authority", async () => {
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata: null,
      runId: "r",
    });
    expect(prompt.indexOf("already started")).toBeLessThan(prompt.indexOf(sections[0]));
    expect(prompt).toContain('never ask the operator to say "Continue"');
    expect(prompt).not.toContain("Terminal handoff");
    const unfinished = prompt.split("**Unfinished:**")[1].split("**Done or Cancelled:**")[0];
    expect(unfinished).toContain("one concise visible reply");
    expect(unfinished).toContain(
      "without a separate Task handoff heading, presentation token or disclosure",
    );
    expect(unfinished).toContain("shared stop-message rule");
    expect(unfinished).toContain("Preserve questionnaire-only transport");
    expect(unfinished).toContain("Keep remaining obligations visible");
    expect(unfinished).toContain("Keep technical evidence and inventories in task/PR state");
    const stopRule = prompt.split(sections[4])[1].split("**Unfinished:**")[0];
    expect(stopRule).toContain(
      "Before stopping with unfinished work, record the reason with `kanban-transition`",
    );
    for (const phase of ["needs-operator", "blocked", "ci-failed", "validation-failed"]) {
      expect(stopRule).toContain(`\`${phase}\``);
    }
    expect(stopRule).not.toContain("`done`");
    expect(stopRule).toContain("When finished, close with `task-finalize`");
    expect(stopRule).toContain("`Continue from where you left off.` automatically");
    expect(unfinished).not.toContain("has not followed the session");
    expect(unfinished).not.toContain("never an invented cause");
    expect(prompt).not.toContain("pivan-task-handoff: unfinished");
    expect(prompt).toContain("## Task handoff <!-- pivan-task-handoff: done -->");
    expect(prompt).toContain("`cancelled` instead of `done`");
    expect(prompt).toContain("The handoff defaults expanded");
    expect(prompt).toContain("not lifecycle evidence or authority");
    expect(prompt).toContain("does not establish Done");
    expect(prompt).toContain("Cancelled is not Done");
    const completion = prompt.split(sections[5])[1];
    expect(completion).toContain("every PR required for the agreed delivery is merged");
    expect(completion).toContain("`--next-action` to say what genuinely remains");
    const ceremony = readFileSync(`${skills}/task/task-lifecycle.md`, "utf8")
      .split("## Close ceremony")[1]
      .split("\n## ")[0];
    expect(ceremony).toContain('--next-action "Nothing remains."');
    expect(ceremony).toContain("specific obligation the operator accepted as unfinished");
  });

  it("renders a signal-first terminal handoff without the technical inventory", async () => {
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata: null,
      runId: "terminal-reporting",
    });
    const [unfinished, terminal] = prompt
      .split("**Unfinished:**")[1]
      .split("**Done or Cancelled:**");
    const handoff = terminal.split(sections[5])[0];
    expect([...handoff.matchAll(/^\d\. \*\*(.+?):\*\*/gm)].map(([, label]) => label)).toEqual([
      "Headline",
      "PR grid",
      "What changed",
      "Needs you",
      "Friction (Done only)",
      "Worth knowing",
    ]);
    expect(handoff).toContain("**TNNNN · <plain task name>: ✅ Done.**");
    expect(handoff).toContain("`❌ Cancelled.`");
    expect(handoff).toContain("the PR count and overall state. Say why if cancelled.");
    expect(handoff).toContain("one row per PR, even for one PR");
    expect(handoff).toContain("`PR | What it delivered | State`");
    expect(handoff).toContain("Link each `#number` and show Merged, Open or Closed as verified");
    expect(handoff).toContain("`PR: N/A — <concrete reason>`");
    expect(handoff).toContain("name the action or say “nothing”");
    expect(handoff).toContain("omit unless an exception matters");
    expect(handoff).toContain("failures, refusals and open obligations");
    expect(handoff).toContain("label unknowns and never call pending green");
    expect(handoff).toContain("technical evidence in task/PR state, not in the visible handoff");
    expect(handoff).toContain("Non-blocking warnings go only in trace");
    expect(handoff).toContain("No details footer");
    expect(handoff).toContain("**Change size (Done only):**");
    expect(handoff).toContain("read the recorded `changeSize` of each merged PR in `kanban.json`");
    expect(handoff).toContain("fenced `pivan-change-size` block");
    expect(handoff).toContain("Do not calculate or format the numbers yourself");
    expect(handoff).toContain("collapsed Change size section");
    expect(handoff).toContain("Omit the block when no merged PR has a record or when Cancelled");
    expect(handoff).not.toMatch(
      /PR: <url>|commit SHAs|repo, branch and base|validation commands|CI\/check state|smoke evidence or N\/A|release-note decision|task-finalize|RESULT|worktree\/branch state|lifecycle judgment separately/,
    );
    expect(unfinished).not.toContain("task-finalize");
    expect(unfinished).not.toContain("Friction recorded");
    expect(prompt).not.toMatch(/terminal inspector/i);
  });

  it("copies the post-close friction count into a separate Done-only link", async () => {
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata: null,
      runId: "friction-count",
    });
    const friction = prompt.split("**Friction (Done only):**")[1].split("\n")[0];
    expect(friction).toContain("After closing, run");
    expect(friction).toContain(
      String.raw`f="$PIVAN_TASK_PATH/friction.md"; if [ -e "$f" ]; then awk '/^### [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2} — [^[:space:]]/ {n++} END {print n+0}' "$f"; else printf '0\n'; fi`,
    );
    expect(friction).toContain("Copy the count; do not tally by hand.");
    expect(friction).toContain("Only when N ≥ 1, add its own line after **Needs you**");
    expect(friction).toContain("[Friction recorded: N entries](/absolute/task/path/friction.md)");
    expect(friction).toContain("use “1 entry” for one");
    expect(friction).toContain("Omit the line on Cancelled or when the count is zero.");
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
    expect(section).toContain("`task/SKILL.md` → Unified run contract");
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
