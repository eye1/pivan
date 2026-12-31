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
  "epic-assistant-rules",
  "epic-assistant-epic-context",
  "epic-assistant-no-epic",
  "duty-session",
  "coordinator-assistant",
  "improvement-coordinator-assistant",
  "coordinator-setup",
  "harness-sync-repair",
  "local-harness-check-repair",
  "kanban-dispatcher",
  "task-friction",
  "storage-cleanup",
  "task-reviewer",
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
    if (command === "read_workspace_file") return "# Workspace defaults\n";
    expect(command).toBe("read_bundled_prompt_template");
    return asset((args as { id: string }).id);
  });
});

describe("app-owned prompt corpus", () => {
  it("parses the bundled questionnaire examples with the production parser", async () => {
    const shared = await readBundledPromptTemplate("questionnaire-clarification");
    const examples = [...shared.content.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, json]) =>
      parseQuestionnairePayload(JSON.parse(json)),
    );
    const questionnaireModes = [
      [false, "The ordinary clarification must open a single-choice form, not a confirmation"],
      [true, "Independent choices must open checkboxes rather than force one answer"],
    ] as const;
    for (const [multiSelect, failure] of questionnaireModes) {
      const parsed = examples.find(
        (payload) => payload && Boolean(payload.questions[0]?.multiSelect) === multiSelect,
      );
      expect(parsed?.questions, failure).toHaveLength(1);
      expect(parsed?.questions[0], failure).toMatchObject({ allowOther: true });
      expect(parsed?.confirmation, failure).toBeUndefined();
    }
  });
  it.each(["Implementation only", "Plan only", "Both"])(
    "carries the %s choice as literal idea data without authorizing Start",
    async (choice) => {
      const idea = `${choice}: read /fixture/artifacts/E0005/settled-change/HANDOFF.md\nKeep literal {{inputContextBlock}}.`;
      const { prompt } = await prepareGuidedCreateTaskLaunchPrompt({
        workspace,
        intake: {
          idea,
          category: "general",
          epicId: epic.id,
          autostartImplementation: false,
        },
      });
      expect(prompt).toContain(["```text", idea, "```"].join("\n"));
      expect(prompt).not.toContain("## Autostart implementation");
    },
  );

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

  it("passes literal idea and screenshot inputs through the actual Create entrypoint", async () => {
    const idea =
      "Keep weekly commitments in chat; structure persistence, not a goals platform.\n### Earlier proposal rejected\nNo manual editing or automatic scoring. {{technicalSpecContractBlock}}";
    const prepared = await prepareGuidedCreateTaskLaunchPrompt({
      workspace,
      intake: {
        idea,
        category: "general",
        epicId: epic.id,
        autostartImplementation: false,
      },
    });
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenCalledWith("read_bundled_prompt_template", {
      id: "guided-create-task",
    });
    expect(prepared.prompt).toContain(["```text", idea, "```"].join("\n"));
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
        epicId: epic.id,
      },
    });
    expect(prepared.prompt).toContain("literal {{notASecondPass}}");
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
      await buildWorkspaceEpicAssistantPrompt({
        epic,
        workspaceRoot: workspace.root,
        assistantTemplate: "builtin:coordinator",
      }),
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
    }
  });
});
