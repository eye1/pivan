import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readBundledPromptTemplate, type PromptTemplateId } from "../services/promptTemplates";
import { parseQuestionnairePayload } from "../features/session-interaction/domain/questionnaire";
import { renderBundledPromptTemplate } from "../lib/bundledPromptRenderer";
import { prepareGuidedCreateTaskLaunchPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import {
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
} from "../features/kanban/model/kanbanHandoffPrompts";
import { makeTaskSummary } from "./factories/index";
import type { WorkspaceSummary } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const root = "src-tauri/harness-prompts";
const ids = [
  "questionnaire-clarification",
  "operator-stop-messages",
  "guided-create-task",
  "guided-create-image-retention",
  "guided-create-autostart-handoff",
  "epic-assistant",
  "harness-sync-repair",
  "local-harness-check-repair",
  "kanban-dispatcher",
  "cockpit-friction-proposal",
  "cockpit-widget-analysis",
  "storage-cleanup",
] as const;
function asset(id: string) {
  return {
    id: id as PromptTemplateId,
    relativePath: `harness-prompts/${id}.md`,
    path: `pivan-bundled://harness-prompts/${id}.md`,
    content: readFileSync(join(root, `${id}.md`), "utf8"),
  };
}
const epic = {
  id: "E0005",
  slug: "fixture",
  path: "/fixture/epics/E0005-fixture",
  statusText: "In progress",
  tasks: [],
};
const workspace: WorkspaceSummary = { root: "/fixture", repos: [], epics: [epic] };

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    expect(command).toBe("read_bundled_prompt_template");
    return asset((args as { id: string }).id);
  });
});

describe("app-owned prompt corpus", () => {
  it("routes fresh Create and task workers through the same shared read and fallback rule", async () => {
    const lines = await Promise.all(
      (["guided-create-task", "kanban-dispatcher"] as const).map(async (id) => {
        const { content } = await readBundledPromptTemplate(id);
        expect(content).not.toContain("### Bundled file:");
        expect(content).not.toMatch(/\bread\s+`?AGENTS\.md/i);
        return content.split("\n").find((line) => line.includes("→ Reusing loaded guidance"));
      }),
    );
    expect(lines[0]).toContain(
      "read any file without usable current content at its advertised path",
    );
    expect(lines[1]).toBe(lines[0]);
  });

  it("begins Storage Cleanup with read-only reporting, not generic CLI help", async () => {
    const { content } = await readBundledPromptTemplate("storage-cleanup");
    const reportPhase = content.split("## Phase 2")[0];
    expect(reportPhase).toContain("read-only inspection, never deletion");
    expect(reportPhase).toContain("`pivan-harness storage-report --json`");
    expect(reportPhase).not.toContain("`pivan-harness --help`");
  });
  it("serves concise clarification guidance with a renderer-compatible ordinary example", async () => {
    const shared = await readBundledPromptTemplate("questionnaire-clarification");
    expect(shared.content).toContain("one direct decision");
    expect(shared.content).toContain("omit repeated background");
    expect(shared.content).toContain("do not hide them for brevity");
    const example = JSON.parse(shared.content.match(/```json\n([\s\S]*?)\n```/)![1]);
    const parsed = parseQuestionnairePayload(example);
    expect(parsed?.questions).toHaveLength(1);
    expect(parsed?.questions[0]).toMatchObject({
      prompt: "Which scope should this cover?",
      options: [{ value: "minimal", label: "Minimal change" }],
      allowOther: true,
    });
    expect(parsed?.confirmation).toBeUndefined();
    expect(parsed?.questions[0].multiSelect).toBeUndefined();
  });
  it("routes safe recovery and friction separately from necessary operator decisions", async () => {
    const { content } = await readBundledPromptTemplate("operator-stop-messages");
    const [beforeAsking, whenStopping] = content.split("## When you need to stop");
    expect(beforeAsking).toContain("goal, settled decisions, current evidence and authority");
    expect(beforeAsking).toMatch(
      /safe, authorized route remains.*verify.*continue without a questionnaire/,
    );
    expect(beforeAsking).toMatch(/diagnostic step that can yield new evidence, not a blind retry/);
    expect(beforeAsking).toContain("Never bypass a gate or guess at permission");
    expect(beforeAsking).toMatch(/`task\/task-state\.md` §0; it is record-only/);
    expect(beforeAsking).toContain("Keep cheap one-offs in the trace");
    expect(beforeAsking).toMatch(/stop only the affected action, finish independent work/);
    expect(beforeAsking).toMatch(
      /Ask only for a necessary operator decision.*recommendation when known/,
    );
    expect(beforeAsking).toContain("existing clarification format and approval rules");
    expect(whenStopping).toMatch(/external party owns the wait.*no operator action is needed/);
  });
  it("serves one standalone stop-message rule that excludes final reports", async () => {
    const rule = await readBundledPromptTemplate("operator-stop-messages");
    const text = rule.content;
    expect(text).toContain("have not seen this session");
    expect(text).toContain("switching in from other work");
    const order = [
      "Which task or session",
      "Why you stopped",
      "What is needed",
      "decision or action",
    ];
    const positions = order.map((phrase) => text.indexOf(phrase));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(text).toContain("without headings or labeled fields");
    expect(text).toContain("never invent a cause");
    expect(text).toContain("do not hide them for brevity");
    expect(text).toContain("does not apply to final completion reports");
    expect(text.length).toBeLessThan(2000);
  });
  it("asks questionnaires for a brief orientation anchor that is not repeated background", async () => {
    const shared = await readBundledPromptTemplate("questionnaire-clarification");
    expect(shared.content).toContain("briefly name the task or session");
    expect(shared.content).toContain("this anchor is not repeated background");
  });
  it("documents the explicit multi-select example with the production parser", async () => {
    const shared = await readBundledPromptTemplate("questionnaire-clarification");
    expect(shared.content).toContain('"multiSelect": true');
    const examples = [...shared.content.matchAll(/```json\n([\s\S]*?)\n```/g)].map((match) =>
      JSON.parse(match[1]),
    );
    const multi = examples
      .map((example) => parseQuestionnairePayload(example))
      .find((payload) => payload?.questions[0].multiSelect);
    expect(multi?.questions[0]).toMatchObject({ id: "improvements", multiSelect: true });
    expect(multi?.confirmation).toBeUndefined();
  });
  it("routes Kanban planning, spec, execution, Resume and review to one readable stage owner", () => {
    const skills = "src-tauri/harness-skills/.agents/skills/task";
    const guide = readFileSync(join(skills, "kanban-stages.md"), "utf8");
    expect(guide).toMatch(/\| Validation\s+\|/);
    expect(guide).toMatch(/\| Delivery\s+\|/);
    expect(guide).toContain("--phase validation");
    expect(guide).toContain("--phase delivery");
    for (const file of ["SKILL.md", "task-state.md", "task-lifecycle.md"]) {
      expect(readFileSync(join(skills, file), "utf8")).toContain("kanban-stages.md");
    }
    for (const id of ids.filter((id) => id.startsWith("kanban-") && id.endsWith("resume"))) {
      const template = asset(id);
      const keys = [
        ...new Set(
          [...template.content.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]),
        ),
      ];
      expect(
        renderBundledPromptTemplate(
          template,
          keys,
          keys,
          Object.fromEntries(keys.map((key) => [key, "fixture"])),
        ),
      ).toContain("task/kanban-stages.md");
    }
  });
  it("routes completion policy without replacing attributed runtime capability", () => {
    const skills = "src-tauri/harness-skills/.agents/skills";
    const owner = readFileSync(join(skills, "task/SKILL.md"), "utf8");
    const boundary = owner.split("### Delivery before agent completion\n")[1].split("\n### ")[0];
    expect(boundary).toContain("every PR required for the agreed delivery must be merged");
    expect(boundary).toContain("task-execution.md#diagnosis-and-bounded-necessary-repair");
    expect(boundary).toContain(
      "Only explicit operator acceptance of this particular unfinished delivery",
    );
    expect(boundary).toMatch(
      /Never infer it from A3, Start, no HITL[^\n]*actor-name attribution or silence/,
    );
    expect(boundary).toContain("not runtime PR-state admission");
    expect(boundary).toMatch(/no historical completion rewrite or automatic closer/i);
    for (const relative of ["task/task-lifecycle.md", "task/task-state.md", "gh-git/SKILL.md"]) {
      expect(readFileSync(join(skills, relative), "utf8")).toContain(
        "#delivery-before-agent-completion",
      );
    }
  });
  it("requires the reported case to pass and returning bugs to get a root-cause fix", () => {
    const execution = readFileSync(
      "src-tauri/harness-skills/.agents/skills/task/task-execution.md",
      "utf8",
    );
    const diagnosis = execution
      .split("## Diagnosis and bounded necessary repair\n")[1]
      .split("\n## ")[0];
    expect(diagnosis).toMatch(
      /operator's data, logs, steps or account, using the same path the app uses/,
    );
    expect(diagnosis).toContain("Confirm that exact case passes after the fix");
    expect(diagnosis).toMatch(
      /cannot run it, say why and leave it unfinished unless the operator accepts it/,
    );
    expect(diagnosis).toContain("SKILL.md#delivery-before-agent-completion");
    expect(diagnosis).toMatch(
      /bug returns after a fix[^\n]*fix the root cause without waiting for approval/,
    );
    expect(diagnosis).toContain("regression test that reproduces the reported case");
    expect(diagnosis).toContain("report what the earlier fix missed");
  });
  it("keeps routine fixtures synthetic without substituting them for the reported case", () => {
    const smoke = readFileSync(
      "src-tauri/harness-skills/.agents/skills/smoke-testing/SKILL.md",
      "utf8",
    );
    const fixtures = smoke
      .split("## Isolate fixtures and bind artifact identity\n")[1]
      .split("\n## ")[0]
      .replace(/\s+/g, " ");
    expect(fixtures).toContain(
      "Default to deterministic synthetic fixtures for routine smoke and regression checks",
    );
    expect(fixtures).toContain("Use live data or real services when the risk calls for them");
    expect(fixtures).toContain(
      "Synthetic fixtures do not replace [verification of the reported case](../task/task-execution.md#diagnosis-and-bounded-necessary-repair)",
    );
    expect(fixtures).toContain(
      "Do not publish live data or copy credentials into source or artifacts",
    );
    expect(fixtures).toContain("Get approval before destructive writes");
    expect(fixtures).toContain("To seed UI alone, use supported nonpublishing fixtures");
  });
  it("routes the prepared-change route to one owner that keeps confirmation and normal delivery", () => {
    const skills = "src-tauri/harness-skills/.agents/skills";
    const lifecycle = readFileSync(join(skills, "task/task-lifecycle.md"), "utf8");
    const owner = lifecycle
      .split("### Prepared change, bookkeeping delivery\n")[1]
      .split("\n## ")[0];
    expect(owner).toMatch(/only after the operator confirms/);
    expect(owner).toMatch(/approval of a ticket proposal, a friction entry, A3, Start or silence/);
    expect(owner).toMatch(/do not commit, push or open a PR/);
    expect(owner).toMatch(/Do not install dependencies, build, run test suites or CI/);
    expect(owner).toMatch(/remove what you created once the handoff is stored/);
    expect(owner).toMatch(/app-assembly inputs, not docs-only/);
    expect(owner).toContain("plus a proposed `slug` when possible");
    expect(owner).toContain("git apply --index --3way");
    expect(owner).toMatch(/fixes what validation finds/);
    expect(owner).toContain("#bounded-implementation-deviation");
    expect(owner).toContain("#unified-run-contract");
    expect(owner).toContain("#delivery-before-agent-completion");
    const route = "`task/task-lifecycle.md` → Prepared change, bookkeeping delivery";
    for (const id of ["epic-assistant", "cockpit-friction-proposal"]) {
      const text = readFileSync(join(root, `${id}.md`), "utf8");
      expect(text, id).toContain(route);
      expect(text, id).toMatch(/only after the operator confirms/);
    }
    expect(readFileSync(join(skills, "task/SKILL.md"), "utf8")).toContain(
      "task-lifecycle.md#prepared-change-bookkeeping-delivery",
    );
    const widget = readFileSync(join(root, "cockpit-widget-analysis.md"), "utf8");
    expect(widget).not.toContain("Prepared change");
    expect(widget).toContain("include a proposed `slug` when possible");
  });

  it("keeps the costly friction bar and record-only improvement entries in the task-state owner", () => {
    const state = readFileSync(
      "src-tauri/harness-skills/.agents/skills/task/task-state.md",
      "utf8",
    );
    const definition = state.split("### What counts as friction\n")[1].split("\n### Recurrence")[0];
    expect(definition).toContain("A finding passes all four tests");
    expect(definition).toMatch(/\*\*Costly:\*\*[^\n]*operator interruption or correction/);
    expect(definition).toMatch(/\*\*Costly:\*\*[^\n]*correctness, safety, privacy or data risk/);
    expect(definition).toMatch(/tidiness or placement issues where nothing was lost/);
    expect(definition).toMatch(
      /single failure or retry resolved quickly in the same session[^\n]*no operator time, wrong result or real risk[^\n]*trace only/,
    );
    expect(definition).toMatch(
      /current task fixes the issue or already owns the fix in its agreed scope[^\n]*trace[^\n]*not in `friction\.md`/,
    );
    expect(state).toContain("Every new entry needs a `Cost:` line.");
    expect(state).toMatch(/- Type: [^\n]*\| improvement\n/);
    expect(state).toMatch(/- Evidence: [^\n]+\n- Cost: <one line: concrete impact or risk[^\n]*>/);
    expect(state).toContain("`Cost: none (idea)`");
    expect(state).toMatch(
      /`improvement`[^\n]*skips the Avoidable and Costly tests[^\n]*name a Layer/,
    );
    expect(state).toMatch(/carry on: do not stop, implement it inline or create a ticket/);
    const cockpit = readFileSync(join(root, "cockpit-friction-proposal.md"), "utf8");
    expect(cockpit).toMatch(
      /`Type: improvement`[^\n]*judge it on value[^\n]*"no ticket" is a normal result/,
    );
    expect(cockpit).not.toMatch(
      /pivan-harness models|planningOverrides|implementationOverrides|autostartImplementation/,
    );
  });

  it("keeps automatic worktree disposal scheduler-owned in rendered guidance", () => {
    const template = asset("kanban-dispatcher");
    const keys = [
      ...new Set(
        [...template.content.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]),
      ),
    ];
    const rendered = renderBundledPromptTemplate(
      template,
      keys,
      keys,
      Object.fromEntries(keys.map((key) => [key, "fixture"])),
    );
    expect(rendered).toContain("Scheduler-owned worktree disposal");
    const skills = "src-tauri/harness-skills/.agents/skills";
    const owner = readFileSync(join(skills, "task/SKILL.md"), "utf8");
    expect(owner).toContain("### Scheduler-owned worktree disposal");
    expect(owner).toContain("Do not initiate task-worktree deletion");
  });

  it("continues post-finalization follow-up in the same session", () => {
    const template = asset("kanban-dispatcher");
    expect(template.content).toMatch(
      /more work here after you finalize, reopen the task \(`task\/task-lifecycle\.md` → Reopen a Done task\) and continue it in this session/,
    );
    const lifecycle = readFileSync(
      join("src-tauri/harness-skills/.agents/skills", "task/task-lifecycle.md"),
      "utf8",
    );
    expect(lifecycle).toContain("## Reopen a Done task");
    expect(lifecycle).toMatch(/live\s+session continues there under the same run contract/);
  });
  it("enrolls exactly the compiled prompt assets with strict single-pass syntax", () => {
    expect(readdirSync(root).sort()).toEqual(ids.map((id) => `${id}.md`).sort());
    for (const id of ids) {
      const template = asset(id);
      const keys = [
        ...new Set(
          [...template.content.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]),
        ),
      ];
      const values = Object.fromEntries(keys.map((key) => [key, "literal {{notASecondPass}}"]));
      const rendered = renderBundledPromptTemplate(template, keys, keys, values);
      if (keys.length) expect(rendered).toContain("literal {{notASecondPass}}");
      else expect(rendered).toBe(template.content);
      expect(template.content.trim()).not.toBe("");
      expect(Buffer.byteLength(template.content)).toBeLessThanOrEqual(256 * 1024);
    }
  });

  it("delivers formation and reconciliation through the actual Create entrypoint without interpreting intent", async () => {
    const idea =
      "Keep weekly commitments in chat; structure persistence, not a goals platform.\n### Earlier proposal rejected\nNo manual editing or automatic scoring. {{technicalSpecContractBlock}}";
    const prepared = await prepareGuidedCreateTaskLaunchPrompt({
      workspace,
      intake: {
        idea,
        category: "general",
        target: { mode: "existing", epicId: epic.id },
        autostartImplementation: false,
      },
    });
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenCalledWith("read_bundled_prompt_template", {
      id: "guided-create-task",
    });
    expect(prepared.prompt).toContain(["```text", idea, "```"].join("\n"));
    const formationAt = prepared.prompt.indexOf("Intent-first engineering formation");
    const packetAt = prepared.prompt.indexOf("## Writing the packet");
    expect(formationAt).toBeGreaterThan(0);
    expect(formationAt).toBeLessThan(packetAt);
    expect(prepared.prompt).toContain("Whole-packet reconciliation");
    expect(prepared.prompt).not.toContain("## Autostart implementation");
    const withImages = prepared.withImages([
      {
        id: "fixture",
        name: "fixture.png",
        tempPath: "/fixture/input.png",
        mimeType: "image/png",
        byteSize: 68,
      },
    ]);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(withImages.startsWith(prepared.prompt)).toBe(true);
    expect(withImages).toContain("## Submitted screenshots");
    expect(withImages).not.toContain("## Autostart implementation");
  });

  it("renders actual initial/repair/dispatcher/resume assets with current workspace context", async () => {
    const prepared = await prepareGuidedCreateTaskLaunchPrompt({
      workspace,
      now: new Date("2026-10-06T00:00:00Z"),
      intake: {
        idea: "literal {{notASecondPass}}",
        category: "general",
        target: { mode: "existing", epicId: epic.id },
      },
    });
    expect(prepared.prompt).toContain("literal {{notASecondPass}}");
    expect(prepared.prompt).toContain("at its advertised path");
    for (const route of [
      "Delivery before agent completion",
      "Unified run contract",
      "Diagnosis and bounded necessary repair",
      "Early smoke and stable-head validation",
      "Checklist phase authoring",
      "`task/kanban-stages.md`",
    ]) {
      expect(prepared.prompt).toContain(route);
    }
    const lifecycle = readFileSync(
      "src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md",
      "utf8",
    );
    expect(lifecycle).toContain("### Checklist phase authoring");
    expect(
      prepared.withImages([
        {
          id: "image",
          name: "fixture.png",
          tempPath: "/fixture/image.png",
          mimeType: "image/png",
          byteSize: 68,
        },
      ]),
    ).toContain('"sourcePath": "/fixture/image.png"');
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(
      await buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot: workspace.root }),
    ).toContain(epic.path);
    expect(
      await buildWorkspaceHarnessSyncRepairPrompt({ workspaceRoot: workspace.root }),
    ).toContain("Workspace root: /fixture");
    expect(
      await buildWorkspaceLocalHarnessCheckRepairPrompt({ workspaceRoot: workspace.root }),
    ).toContain("Workspace root: /fixture");
    const task = makeTaskSummary({ path: `${epic.path}/T1181-fixture`, id: "T1181" });
    const dispatcher = await renderWorkspaceSingleCardDispatcherPrompt({
      task,
      metadata: null,
      runId: "fixture-run",
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
    });
    expect(dispatcher).toContain(`${task.path}/tech-spec.md`);
    expect(dispatcher).toContain("## 5. Stopping and reporting");
    expect(dispatcher).toContain("**Unfinished:** give one concise visible reply");
    expect(dispatcher).toContain(
      "without a separate Task handoff heading, presentation token or disclosure",
    );
    expect(dispatcher).toContain("Preserve questionnaire-only transport");
    expect(dispatcher).not.toContain("pivan-task-handoff: unfinished");
    expect(dispatcher).toContain("## Task handoff <!-- pivan-task-handoff: done -->");
    expect(dispatcher).toContain("`cancelled` instead of `done`");
    expect(dispatcher).toContain("The handoff defaults expanded");
    expect(dispatcher).not.toContain("Terminal handoff");
    const handoff = dispatcher.split("**Done or Cancelled:**")[1].split("\n## 6.")[0];
    expect(handoff).toMatch(
      /\*\*Headline:\*\*[\s\S]*\*\*PR grid:\*\*[\s\S]*\*\*What changed:\*\*[\s\S]*\*\*Needs you:\*\*[\s\S]*\*\*Worth knowing:\*\*/,
    );
    expect(handoff).toContain("`PR | What it delivered | State`");
    expect(handoff).toContain("Non-blocking warnings go only in trace");
    expect(
      handoff.replace("Copy N from `Friction entries: N` printed by `task-finalize`.", ""),
    ).not.toMatch(/PR: <url>|commit SHAs|release-note decision|task-finalize|RESULT/);
    for (const gate of ["QA manual smoke gate:", "Review/PR gate:", "Deploy/release gate:"]) {
      expect(dispatcher).toContain(gate);
    }
    expect(
      await buildWorkspaceKanbanPreflightResumePrompt({ taskId: task.id, runId: "fixture-run" }),
    ).toContain("fixture-run");
    expect(
      await buildWorkspaceKanbanRunningResumePrompt({
        taskId: task.id,
        runId: "fixture-run",
        cockpitSessionId: 7,
        rpcSessionId: "rpc",
      }),
    ).toContain("cockpit session 7");
    const clean = await buildWorkspaceKanbanCleanSessionResumePrompt({
      taskId: task.id,
      rpcSessionId: "rpc",
      sessionPath: "/fixture/history",
      autoPromptSent: false,
    });
    expect(clean).toContain("does not auto-send `Continue from where you left off.`");
    const sent = await buildWorkspaceKanbanCleanSessionResumePrompt({
      taskId: task.id,
      rpcSessionId: "rpc",
      sessionPath: "/fixture/history",
    });
    expect(sent).toContain("sends exactly `Continue from where you left off.`");
    const resumes = [
      sent,
      clean,
      await buildWorkspaceKanbanRunningResumePrompt({
        taskId: task.id,
        runId: "fixture-run",
        cockpitSessionId: 7,
        rpcSessionId: "rpc",
      }),
      await buildWorkspaceKanbanInterruptedResumePrompt({ taskId: task.id, runId: "fixture-run" }),
    ];
    for (const resume of resumes) {
      expect(resume).toContain(task.id);
      expect(resume).toContain("task apply");
    }
    expect(
      await buildWorkspaceKanbanInterruptedResumePrompt({ taskId: task.id, runId: "fixture-run" }),
    ).toContain("preserved Pi session file");
  });
});
