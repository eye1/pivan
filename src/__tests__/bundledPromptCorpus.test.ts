import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readWorkspacePromptTemplate, type PromptTemplateId } from "../services/promptTemplates";
import { renderWorkspacePromptTemplate } from "../lib/workspacePromptRenderer";
import { prepareGuidedCreateTaskLaunchPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import { buildRemoteCiRepairPrompt } from "../features/monitoring/prompts/remoteCiRepairPrompt";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import {
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
} from "../features/kanban/prompts/kanbanHandoffPrompts";
import { makeTaskSummary } from "./factories/index";
import type { WorkspaceSummary } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const root = "src-tauri/harness-prompts";
const ids = [
  "guided-create-task",
  "epic-assistant",
  "harness-sync-repair",
  "local-harness-check-repair",
  "remote-ci-repair",
  "kanban-dispatcher",
  "kanban-preflight-resume",
  "kanban-running-resume",
  "kanban-clean-session-resume",
  "kanban-interrupted-resume",
  "kanban-transition-resume",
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
    expect(command).toBe("read_workspace_prompt_template");
    return asset((args as { id: string }).id);
  });
});

describe("app-owned prompt corpus", () => {
  it("routes Kanban planning, spec, execution, Resume and review to one readable stage owner", () => {
    const skills = "src-tauri/harness-skills/.agents/skills/rh-task";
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
        renderWorkspacePromptTemplate(
          template,
          keys,
          keys,
          Object.fromEntries(keys.map((key) => [key, "fixture"])),
        ),
      ).toContain("rh-task/kanban-stages.md");
    }
  });
  it("routes completion policy without replacing attributed runtime capability", () => {
    const skills = "src-tauri/harness-skills/.agents/skills";
    const owner = readFileSync(join(skills, "rh-task/SKILL.md"), "utf8");
    const boundary = owner.split("### Delivery before agent completion\n")[1].split("\n### ")[0];
    expect(boundary).toMatch(/every PR required for the agreed delivery is merged/);
    expect(boundary).toMatch(/Only the operator may explicitly accept completion/);
    expect(boundary).toMatch(/cannot self-accept[\s\S]*actor-name attribution or silence/);
    expect(boundary).toContain("not runtime PR-state admission");
    expect(boundary).toContain("no historical completion rewrite or automatic closer");
    for (const relative of [
      "rh-task/task-lifecycle.md",
      "rh-task/task-state.md",
      "rh-gh-git/SKILL.md",
    ]) {
      expect(readFileSync(join(skills, relative), "utf8")).toContain(
        "#delivery-before-agent-completion",
      );
    }
    expect(readFileSync("src-tauri/workspace-scaffold/AGENTS.md", "utf8")).toMatch(
      /Only explicit operator acceptance of this particular unfinished delivery[\s\S]*Autonomy, Start and attribution are not that acceptance/,
    );
    // Backend-only transition and preflight must not omit the owner route.
    for (const id of ["kanban-preflight-resume", "kanban-transition-resume"]) {
      const template = asset(id);
      const key = id === "kanban-preflight-resume" ? ["taskId", "runId"] : ["targetLane"];
      const rendered = renderWorkspacePromptTemplate(
        template,
        key,
        key,
        Object.fromEntries(key.map((k) => [k, "fixture"])),
      );
      expect(rendered).toContain("rh-task/SKILL.md#delivery-before-agent-completion");
      expect(rendered).toContain("unless the operator explicitly accepts");
    }
  });
  it("keeps automatic worktree disposal scheduler-owned in rendered guidance", () => {
    const template = asset("kanban-dispatcher");
    const keys = [
      ...new Set(
        [...template.content.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]),
      ),
    ];
    const rendered = renderWorkspacePromptTemplate(
      template,
      keys,
      keys,
      Object.fromEntries(keys.map((key) => [key, "fixture"])),
    );
    expect(rendered).toContain("Age comes only from the current canonical checklist");
    expect(rendered).toContain("owner-written `Closed at`");
    expect(rendered).toContain("date/status retains resources");
    expect(rendered).not.toContain("observation grace");
    const skills = "src-tauri/harness-skills/.agents/skills";
    for (const text of [
      rendered,
      readFileSync(join(skills, "rh-task/SKILL.md"), "utf8"),
      readFileSync(join(skills, "rh-task/task-lifecycle.md"), "utf8"),
      readFileSync(join(skills, "rh-gh-git/SKILL.md"), "utf8"),
    ]) {
      expect(text).toContain("scheduler exclusively owns automatic task-worktree disposal");
      expect(text).toContain("Do not initiate task-worktree deletion");
      expect(text).toContain("including after Done");
    }
  });
  it("enrolls exactly twelve assets, including backend-only transition, with strict single-pass syntax", () => {
    expect(readdirSync(root).sort()).toEqual(ids.map((id) => `${id}.md`).sort());
    for (const id of ids) {
      const template = asset(id);
      const keys = [
        ...new Set(
          [...template.content.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]),
        ),
      ];
      const values = Object.fromEntries(keys.map((key) => [key, "literal {{notASecondPass}}"]));
      const rendered = renderWorkspacePromptTemplate(template, keys, keys, values);
      expect(rendered).toContain("literal {{notASecondPass}}");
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
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("read_workspace_prompt_template", {
      id: "guided-create-task",
    });
    expect(prepared.prompt).toContain(["```text", idea, "```"].join("\n"));
    const formationAt = prepared.prompt.indexOf(
      "rh-task/task-lifecycle.md#intent-first-engineering-formation",
    );
    const specAt = prepared.prompt.indexOf("#### Technical-spec execution packet");
    expect(formationAt).toBeGreaterThan(0);
    expect(formationAt).toBeLessThan(specAt);
    expect(prepared.prompt).toContain("rh-task/task-lifecycle.md#whole-packet-reconciliation");
    expect(prepared.prompt).toContain("do not resurrect earlier rejected proposals");
    expect(prepared.prompt).not.toContain("## Autostart implementation");
    // Attachment preparation must retain the same instructions without loading another asset.
    const withImages = prepared.withImages([
      {
        id: "fixture",
        name: "fixture.png",
        tempPath: "/fixture/input.png",
        mimeType: "image/png",
        byteSize: 68,
      },
    ]);
    expect(invoke).toHaveBeenCalledTimes(1);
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
    expect(prepared.prompt).toContain("advertised native Pi skill location");
    expect(prepared.prompt).toContain("rh-task/SKILL.md#delivery-before-agent-completion");
    expect(prepared.prompt).toContain("Kanban-aware planning/Create/spec-writing");
    expect(prepared.prompt).toContain("rh-task/kanban-stages.md");
    expect(prepared.prompt).toMatch(
      /Only explicit operator acceptance[\s\S]*autonomy, Start or actor attribution cannot supply it/,
    );
    // Common future spec defaults reach the actual Create entrypoint as routes to their
    // owners plus the publication/merge essentials, not a copied policy narrative.
    const sequencingOwner = "delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation";
    for (const route of [
      sequencingOwner,
      "rh-task/SKILL.md#unified-run-contract",
      "rh-task/SKILL.md#diagnosis-and-bounded-necessary-repair",
    ]) {
      expect(prepared.prompt).toContain(route);
    }
    expect(prepared.prompt).toContain("not a mandatory stage machine");
    expect(prepared.prompt).toContain("permit publication while hosted CI is pending");
    expect(prepared.prompt).toContain("exact current PR head must actually succeed before merge");
    expect(prepared.prompt).toContain("Do not regenerate default full-local");
    const sequencing = readFileSync(
      "src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md",
      "utf8",
    ).split("## Early smoke and stable-head validation\n")[1];
    expect(sequencing).toMatch(
      /cheap affected checks plus the build[\s\S]*early risk-selected smoke[\s\S]*stable PR head before checked merge/,
    );
    expect(sequencing).toContain("old-head green stays history, never transfers");
    expect(sequencing).toContain(
      "same-code launcher/fixture/infrastructure refusal is diagnosed in its own layer",
    );
    // The real bundled asset consumes the same authoring block exactly once.
    expect(prepared.prompt.split("Give each checklist phase one coherent outcome")).toHaveLength(2);
    expect(prepared.prompt).toContain("Several phases may share a stage");
    expect(prepared.prompt).toContain("only in existing Kanban metadata, not checklist Notes");
    expect(prepared.prompt).toContain("preserve partial failures and do only residual bookkeeping");
    expect(prepared.prompt).toContain(
      "completed and checked before authorized lifecycle finalization",
    );
    expect(prepared.prompt).toContain("Preserve close gates and unfinished-delivery rules");
    const lifecycle = readFileSync(
      "src-tauri/harness-skills/.agents/skills/rh-task/task-lifecycle.md",
      "utf8",
    );
    expect(lifecycle).toContain("### Checklist phase authoring");
    expect(lifecycle).toContain("same-stage milestones with new PR/head/result facts");
    expect(lifecycle).toContain("Do not omit helper-unowned obligations");
    expect(lifecycle).toContain("reason to migrate/reject historical phase prose");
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
    expect(invoke).toHaveBeenCalledTimes(1);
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
    // The real corpus/IPC route delivers the continuity rule, not just the sync shell.
    expect(dispatcher).toContain("execute the next unfinished action now in this same session");
    expect(dispatcher).toContain("the reporting template below is not permission to stop");
    expect(dispatcher).toContain("only after legitimate completion or a genuine stop above");
    expect(dispatcher).toContain(
      "Keep worktrees and aliases inspectable while validation/delivery remains",
    );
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
    const ownerRoute = "delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation";
    const owner = readFileSync(
      "src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md",
      "utf8",
    );
    expect(owner).toContain("## Early smoke and stable-head validation");
    for (const resume of resumes) {
      expect(resume).toContain("rh-task/SKILL.md#delivery-before-agent-completion");
      expect(resume).toMatch(
        /all required delivery PRs merged[\s\S]*only explicit operator acceptance/,
      );
      expect(resume).toContain("bounded task-ci-wait observations");
      expect(resume).toContain("Unattended merging is retired");
      expect(resume).toContain(ownerRoute);
      expect(resume).toContain("early iterative actual smoke after cheap checks/necessary build");
      expect(resume).toMatch(
        /saved-setup\/fresh-results.*exact-head\/current-attempt\/source success/,
      );
      expect(resume).toContain("explicit repository/base CI yes/no");
      expect(resume).toContain(
        "refreshed only on operator request without recurring configuration discovery",
      );
      expect(resume).toContain("explicit CI=no is hosted N/A, not tests passed");
      expect(resume).toContain(
        "committed clean primary/main catalog, never feature-controlled setup",
      );
      expect(resume).toMatch(/repository CI owns applicability/);
      expect(resume).toContain("Missing/unknown/contradictory setup");
      expect(resume).toContain("real provider/review/protection refusals remain gates");
      expect(resume).toContain("no automatic historical waiver");
      expect(resume).toContain("Stop/Pause");
    }
    expect(
      await buildWorkspaceKanbanInterruptedResumePrompt({ taskId: task.id, runId: "fixture-run" }),
    ).toContain("preserved Pi session file");
  });

  it("strictly validates remote-CI evidence without recursively rendering inserted values or fallback", async () => {
    const input = {
      workspaceRoot: "/fixture",
      task: makeTaskSummary(),
      request: {
        requestId: "req",
        epicId: epic.id,
        epicPath: epic.path,
        taskId: "T1181",
        taskPath: "/fixture/task",
        repository: { label: "fixture", owner: "fixture", name: "fixture" },
        kind: "base" as const,
        workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
        requiredChecks: [],
        targetBranch: "main",
        targetRef: "refs/heads/main",
        requiredSha: "literal {{notASecondPass}}",
        registeredAt: "2026-10-06T00:00:00Z",
        state: "failed" as const,
        pullRequest: null,
        lastObservation: null,
      },
    };
    expect(await buildRemoteCiRepairPrompt(input)).toContain("literal {{notASecondPass}}");
    for (const content of ["{{unknown}}", "missing evidence", "{{ REMOTE_CI_EVIDENCE"]) {
      vi.mocked(invoke).mockResolvedValueOnce({ ...asset("remote-ci-repair"), content });
      await expect(buildRemoteCiRepairPrompt(input)).rejects.toThrow(/invalid/);
    }
    vi.mocked(invoke).mockRejectedValueOnce(new Error("bundled command failed"));
    await expect(readWorkspacePromptTemplate("remote-ci-repair")).rejects.toThrow(
      "bundled command failed",
    );
  });
});
