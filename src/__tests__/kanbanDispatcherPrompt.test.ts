import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  renderSingleCardDispatcherPrompt,
  renderWorkspaceSingleCardDispatcherPrompt,
} from "../features/kanban/prompts/kanbanDispatcherPrompt";
import { buildSingleCardDispatcherPrompt } from "../features/kanban/model/kanbanPromptTemplate";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";

vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
const template = {
  id: "kanban-dispatcher" as const,
  relativePath: "harness-prompts/kanban-dispatcher.md",
  path: "pivan-bundled://harness-prompts/kanban-dispatcher.md",
  content: readFileSync("src-tauri/harness-prompts/kanban-dispatcher.md", "utf8"),
};
const scopeApprovalRoute = "rh-task/SKILL.md#material-scope-changes-require-operator-approval";
const taskSkill = readFileSync("src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md", "utf8");
const stages = [
  "## 1. Current run and controls",
  "## 2. Read the packet and start work",
  "## 3. Validate and recover — when applicable",
  "## 4. Deliver — when applicable",
  "## 5. Stops and reporting — only at the relevant boundary",
  "## 6. Completion and resources — only when finishing",
];
const task = makeTaskSummary({
  id: "T1484",
  slug: "literal {{taskId}}",
  path: "/fixture with spaces/epics/E9999-fixture/T1484-prompt's-controls",
});

beforeEach(() => {
  vi.mocked(readWorkspacePromptTemplate).mockReset().mockResolvedValue(template);
});

function stage(prompt: string, index: number) {
  return prompt.split(stages[index])[1].split(stages[index + 1] ?? "END OF PROMPT")[0];
}

describe("dispatcher stage hierarchy and controls", () => {
  it.each([
    undefined,
    null,
    { qaManualSmoke: true },
    { reviewPr: true },
    { deployRelease: true },
    { qaManualSmoke: true, reviewPr: true, deployRelease: true },
  ])("matches actual-asset output, order and stage ownership with gates %j", async (hitlGates) => {
    const input = { task, metadata: null, runId: "actual-asset-run", hitlGates };
    const bundled = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(input)).toBe(bundled);
    expect(buildSingleCardDispatcherPrompt(input)).toBe(bundled);
    expect(readWorkspacePromptTemplate).toHaveBeenCalledExactlyOnceWith("kanban-dispatcher");
    expect(bundled.match(/^## [1-6]\. .+$/gm)).toEqual(stages);
    expect(bundled).toContain("literal {{taskId}}"); // Substituted data is never rendered again.
    expect(bundled).toContain(task.path);
    expect(stage(bundled, 0)).toContain("Run ID: actual-asset-run");
    expect(stage(bundled, 0)).toContain("already-started worker");
    expect(stage(bundled, 0)).toContain("Current Stop/Pause");
    expect(stage(bundled, 0)).toContain("Only on explicit operator chat naming a target");
    expect(stage(bundled, 1)).toContain(`${task.path}/tech-spec.md`);
    expect(stage(bundled, 1)).toContain("not a mechanical launch veto or invented exemption");
    expect(stage(bundled, 1)).toContain("not fresh task/control reads");
    // The actual asset and compatibility shell both reach the canonical boundary
    // before ordinary work, independently of selected HITL controls.
    expect(bundled.split(scopeApprovalRoute)).toHaveLength(2);
    expect(stage(bundled, 1)).toContain(scopeApprovalRoute);
    expect(bundled.indexOf(scopeApprovalRoute)).toBeLessThan(
      bundled.indexOf("- Execute the next unfinished"),
    );
    expect(stage(bundled, 1)).toContain("wait for actual scoped operator approval");
    expect(stage(bundled, 1)).toContain("bounded necessary repairs remain autonomous");
    const uiRoute = stage(bundled, 1)
      .split("\n")
      .find((line) => line.startsWith("- For UI-affecting"))!;
    expect(uiRoute).toMatch(
      /read applicable repository UI design\/copy guidance.*packet's presentation intent before editing/,
    );
    expect(uiRoute).toContain("implementation and review/visual smoke");
    expect(uiRoute).toContain("actual changed and adjacent rendering");
    expect(uiRoute).toContain("not just string presence or render success");
    expect(uiRoute).toContain("Keep non-UI work unchanged");
    expect(bundled).not.toContain("product-overview.md#ui-design-and-copy");
    expect(stage(bundled, 1)).toContain("pivan-harness task-source-setup");
    expect(stage(bundled, 1)).toContain("exclusively in existing kanban.json");
    expect(stage(bundled, 1)).not.toContain("in checklist Notes and trace");
    expect(stage(bundled, 1)).toContain("schema-v1 repository records");
    expect(stage(bundled, 2)).toContain("delivery gates, not automatic stops");
    expect(stage(bundled, 2)).toContain("one same-content retry");
    expect(stage(bundled, 2)).toContain("Repair deterministic assertion/build/config failures");
    expect(stage(bundled, 2)).toContain("Never skip/quarantine tests, weaken assertions");
    expect(stage(bundled, 2)).toMatch(/Linux.*cannot prove macOS behavior/);
    expect(stage(bundled, 2)).toContain("all new/changed tests");
    expect(stage(bundled, 2)).toContain(
      "permits push and PR creation/update while hosted CI is pending",
    );
    expect(stage(bundled, 2)).toContain("old/new scope");
    expect(stage(bundled, 2)).toContain("original failed-run disposition");
    expect(stage(bundled, 2)).toContain("pr-smoke-assets");
    expect(stage(bundled, 3)).toContain("promptly populate PR metadata");
    expect(stage(bundled, 3)).toContain("rh-task/kanban-stages.md");
    expect(stage(bundled, 1)).toContain("rh-task/kanban-stages.md");
    expect(stage(bundled, 3)).toContain(
      "every applicable required hosted check must actually succeed",
    );
    expect(stage(bundled, 3)).toContain("exact current repository/PR/head/base");
    expect(stage(bundled, 3)).toMatch(/repository CI owns applicability\/N\/A/i);
    expect(stage(bundled, 3)).toContain("saved-setup/fresh-results contract");
    expect(stage(bundled, 3)).toContain("explicit repository/base CI yes/no");
    expect(stage(bundled, 3)).toContain("refresh only on operator request");
    expect(stage(bundled, 3)).toContain("fresh exact-head/current-attempt/source success");
    expect(stage(bundled, 3)).toContain("explicit CI=no is hosted N/A, not tests passed");
    expect(stage(bundled, 3)).toContain(
      "committed clean primary/main catalog, never feature-controlled setup",
    );
    expect(stage(bundled, 3)).not.toContain("classifier-declared");
    expect(stage(bundled, 3)).toContain(
      "Post-merge main CI stays registered asynchronous monitoring",
    );
    expect(stage(bundled, 3)).toContain("pivan-harness task-ci-wait --repository");
    expect(stage(bundled, 3)).toContain("300-second invocation and 30-second cadence");
    expect(stage(bundled, 3)).toContain("final bounded observation");
    expect(stage(bundled, 3)).toContain(
      "Unattended merge handoffs/grants/execution and timeout fallbacks are retired",
    );
    expect(stage(bundled, 3)).not.toContain("handoff with --request-id");
    expect(stage(bundled, 3)).toContain("## Pivan task");
    expect(stage(bundled, 4)).toContain("Do not create a stop or approval gate");
    expect(stage(bundled, 4)).toContain("first content line under `Terminal handoff`");
    expect(stage(bundled, 4)).toContain("PR: N/A — <reason>");
    expect(stage(bundled, 5)).toContain("optional observations, not lifecycle admission");
    expect(stage(bundled, 5)).toContain("finalized-partial");
    expect(stage(bundled, 5)).toContain("Native worker settlement");
    expect(stage(bundled, 5)).toContain("Do not initiate task-worktree deletion");
    // Stage blocks are composed once; completion-only operations do not leak into startup.
    for (const token of [
      "one same-content retry",
      "task-ci-wait --repository",
      "terminal-evidence record",
      "task-finalize <task-path> --close-authorized",
      "scheduler exclusively owns automatic task-worktree disposal",
    ]) {
      expect(bundled.split(token)).toHaveLength(2);
      expect(stage(bundled, 1)).not.toContain(token);
    }
    for (const [key, label] of [
      ["qaManualSmoke", "QA manual smoke gate:"],
      ["reviewPr", "Review/PR gate:"],
      ["deployRelease", "Deploy/release gate:"],
    ] as const) {
      expect(stage(bundled, 0).includes(label)).toBe(Boolean(hitlGates?.[key]));
    }
  });

  // These scenarios select delivered instruction contracts, not simulated model decisions.
  it.each([
    [
      "prereads/planning/setup/inspection",
      /Prereads, planning, worktree setup, code inspection and progress summaries are intermediate work/,
    ],
    [
      "preparation-only no-blocker summary",
      /worktree prepared, code inspected; implementation remains; no blocker established.*means continue working, not finalize a reply/,
    ],
    [
      "phase or progress checkpoint",
      /Completing preparation or a phase, writing a progress summary.*do not justify ending/,
    ],
    [
      "routine repair and progressing CI",
      /routine debugging with a safe authorized path, and useful progressing CI waits do not justify ending/,
    ],
  ])("requires same-session continuation after %s", async (_scenario, rule) => {
    const input = { task, metadata: null, runId: "continuity" };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(input)).toBe(prompt);
    expect(prompt).toMatch(rule);
    expect(prompt.indexOf("already-started implementation run")).toBeLessThan(
      prompt.indexOf(stages[0]),
    );
    expect(prompt).toContain("execute the next unfinished action now in this same session");
    expect(prompt).toContain("do not ask the operator to say Continue");
    expect(stage(prompt, 4)).toContain("the reporting template below is not permission to stop");
    expect(stage(prompt, 4)).toContain("Mid-run commentary and state persistence are nonterminal");
    expect(stage(prompt, 4)).not.toContain("End the session with a `Terminal handoff`");
  });

  it.each([
    ["no selected HITL gates", null],
    ["selected human gates", { qaManualSmoke: true, reviewPr: true, deployRelease: true }],
  ])("keeps genuine stop and completion reporting with %s", async (_scenario, hitlGates) => {
    const input = { task, metadata: null, runId: "genuine-boundary", hitlGates };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(input)).toBe(prompt);
    const reporting = stage(prompt, 4);
    expect(reporting).toMatch(
      /actual applicable blocker, required operator decision or explicit operator-directed stop\/disposition/,
    );
    expect(reporting).toContain("Preserve current Stop/Pause, ownership/exclusion");
    expect(reporting).toContain("restrict only affected actions and never fabricate completion");
    expect(reporting).toContain("only after legitimate completion or a genuine stop above");
    expect(reporting).toContain("When legitimately ending, include a `Terminal handoff` section");
    expect(reporting).toContain("first content line under `Terminal handoff` must be `PR: <url>`");
    expect(reporting).toContain(
      "For a mid-session question, give context at that boundary without pretending the task is terminal",
    );
    expect(reporting).toContain("preserve any applicable questionnaire transport shape");
    expect(stage(prompt, 2)).toContain(
      "stop/escalate when no useful new evidence or safe path remains or a real gate requires it",
    );
    expect(stage(prompt, 3)).toContain("unsafe branch state, missing credentials/network");
    expect(stage(prompt, 3)).toContain("real provider/review/protection refusals remain gates");
    expect(stage(prompt, 5)).toContain(
      "Only genuine explicit operator acceptance of this particular unfinished delivery",
    );
    expect(stage(prompt, 5)).toContain(
      "confirm every PR required for the agreed delivery is merged using current provider facts",
    );
  });

  it.each([
    [
      "unstable behavior",
      /cheap affected checks plus necessary build[\s\S]*early risk-selected smoke[\s\S]*diagnose\/fix and repeat affected checks\/smoke until stable/,
    ],
    [
      "smoke correction after green",
      /code correction after green CI[\s\S]*fresh affected local checks\/smoke[\s\S]*resulting current PR head[\s\S]*old-head green remains history, never transfers/,
    ],
    [
      "same-code launcher refusal",
      /same-code launcher\/fixture\/infrastructure refusal[\s\S]*layer-specific diagnosis[\s\S]*unrelated valid same-head CI[\s\S]*required smoke remains unsatisfied/,
    ],
    [
      "neutral versus uncertain integration",
      /Neutral integration retains only demonstrably unaffected source-qualified evidence[\s\S]*shared\/adjacent\/uncertain impact expands relevant validation/,
    ],
    [
      "later main advancement",
      /main-tip advancement alone does not require endless[\s\S]*provider up-to-date\/merge-queue and required integration-candidate checks still bind/,
    ],
    [
      "intentional early hosted feedback",
      /preference, not a mandatory stage machine[\s\S]*early PRs\/hosted runs can buy feedback\/collaboration/,
    ],
    [
      "artifact-dependent smoke",
      /remote-produced-artifact smoke follows its necessary build[\s\S]*preserve native\/macOS\/artifact requirements/,
    ],
  ])("renders the %s sequencing decision without weakening gates", async (_scenario, rule) => {
    const input = { task, metadata: null, runId: "sequencing" };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(input)).toBe(prompt);
    expect(stage(prompt, 2)).toMatch(rule);
    expect(stage(prompt, 2)).toContain("not a full-local entry toll before smoke");
    expect(stage(prompt, 3)).toContain("exact current repository/PR/head/base");
    expect(stage(prompt, 3)).toMatch(
      /Missing\/unknown\/contradictory setup.*real provider\/review\/protection refusals remain gates/,
    );
    expect(stage(prompt, 3)).toMatch(
      /old\/unrelated or skipped required results never prove success/,
    );
    expect(stage(prompt, 2)).toContain("Never skip/quarantine tests, weaken assertions");
  });

  // Instruction contracts, not a model simulation or provider/merge certificate.
  it.each([
    [
      "merged delivery",
      /confirm every PR required for the agreed delivery is merged using current provider facts[\s\S]*remaining task contract under saved gates/,
    ],
    [
      "foreground delivery ownership",
      /Retain foreground ownership through useful bounded feature-CI waits[\s\S]*provider confirmation[\s\S]*pending timeout alone is not a session-end gate/,
    ],
    [
      "failed or uncertain delivery",
      /Open, failed, refused, unknown or closed-unmerged delivery remains unfinished/,
    ],
    ["multiple PRs", /One merged PR does not finish a multi-PR\/repository task/],
    [
      "operator exception",
      /Only genuine explicit operator acceptance of this particular unfinished delivery[\s\S]*actual decision\/source, remaining obligations and disposition/,
    ],
    [
      "no inferred exception",
      /cannot self-accept[\s\S]*A3, Start\/autostart, no HITL gates, end-to-end instructions, runner acknowledgment, actor-name attribution or silence/,
    ],
    [
      "legitimate no-PR task",
      /Legitimate no-PR tasks assess their agreed deliverables without inventing a PR[\s\S]*explicit release\/deploy deliverables still bind/,
    ],
  ])("delivers the %s completion boundary through both render paths", async (_case, boundary) => {
    const input = { task, metadata: null, runId: "delivery" };
    const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
    expect(renderSingleCardDispatcherPrompt(input)).toBe(prompt);
    expect(prompt).toMatch(boundary);
    expect(stage(prompt, 5)).toContain("rh-task/SKILL.md#delivery-before-agent-completion");
    expect(stage(prompt, 5)).toContain("runtime capability is unchanged");
    expect(stage(prompt, 5)).toContain("waiting for post-merge main CI");
    expect(stage(prompt, 5)).not.toContain(
      "When the operator or authorized session accepts completion",
    );
  });

  it("keeps task prohibitions and stops visible independently of unselected human gates", async () => {
    const metadata = makeKanbanMetadata({
      autonomyLevel: "A2",
      allowedActions: ["diagnose"],
      forbiddenActions: ["merge", "manual deployment"],
      stopConditions: ["hosted-ci required", "operator pause"],
    });
    for (const saved of [metadata, undefined]) {
      const input = { task, metadata: saved, runId: "controls", hitlGates: null };
      const prompt = await renderWorkspaceSingleCardDispatcherPrompt(input);
      expect(renderSingleCardDispatcherPrompt(input)).toBe(prompt);
      expect(stage(prompt, 0)).toContain("Selected HITL gates: none");
      if (saved) {
        expect(stage(prompt, 0)).toContain("autonomy A2");
        expect(stage(prompt, 0)).toContain("Task-specific allowed actions: diagnose.");
        expect(stage(prompt, 0)).toContain(
          "Task-specific forbidden actions: merge, manual deployment.",
        );
        expect(stage(prompt, 0)).toContain("hosted-ci required; operator pause");
      } else {
        expect(stage(prompt, 0)).toContain("autonomy A3");
        expect(stage(prompt, 0)).toContain("No task-specific policy exceptions");
      }
      expect(stage(prompt, 3)).toContain("Failed required checks");
      expect(stage(prompt, 3)).toContain(
        "They do not globally block explicitly authorized analysis",
      );
      expect(stage(prompt, 3)).toContain("exact-head hosted requirements");
      expect(stage(prompt, 3)).toContain("never replay or a rollback claim");
    }
  });

  it("delivers a resolving scope route without replacing repair or independent controls", () => {
    const anchor = scopeApprovalRoute.split("#")[1];
    const sectionHeading = taskSkill
      .split("\n")
      .find(
        (line) =>
          line.startsWith("### ") && line.slice(4).toLowerCase().replace(/ /g, "-") === anchor,
      );
    expect(sectionHeading).toBeDefined();
    const boundary = taskSkill.split(`${sectionHeading}\n`)[1].split("\n### ")[0];
    // Selected authority boundaries, not an editorial snapshot or model classifier.
    expect(boundary).toMatch(/Before implementing affected material expansion, stop/);
    expect(boundary).toMatch(/Wait for genuine operator approval of that specific delta/);
    expect(boundary).toMatch(/Silence, denial, ambiguous consent[\s\S]*do not authorize expansion/);
    expect(boundary).toMatch(/Narrow permission[\s\S]*covers only that named work/);
    expect(boundary).toMatch(/Small localized task-needed adaptations[\s\S]*remain autonomous/);
    expect(boundary).toMatch(
      /Current Stop\/Pause, ownership and independent safety\/human gates still bind/,
    );
    expect(taskSkill).toContain("Outside the initial file list alone is not an approval gate");
    expect(taskSkill).toContain("documenting a delta is not operator approval for it");
    expect(taskSkill.match(new RegExp(`\\]\\(#${anchor}\\)`, "g"))).toHaveLength(2);
  });

  it("uses only current canonical closure age and retains invalid/absent evidence", () => {
    const prompt = renderSingleCardDispatcherPrompt({ task, metadata: null, runId: "retention" });
    const completion = stage(prompt, 5);
    expect(completion).toContain("owner-written `Closed at`");
    expect(completion).toContain(
      "Missing, duplicate, malformed or future date/status retains resources",
    );
    expect(completion).toContain("never supply fallback grace");
    expect(completion).not.toMatch(
      /observation grace|generation-bound observation|reclosure restarts grace/,
    );
    expect(completion).toContain("six full hours");
    expect(completion).toContain("seven full days");
    expect(completion).toContain("do not veto disposal or renew closure age");
    expect(completion).toContain("Recovery is not guaranteed");
  });

  it("rejects missing worker controls and obsolete active constraints without fallback", async () => {
    for (const [content, error] of [
      [template.content.replace("{{workerControlsBlock}}", ""), /required placeholder/],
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
