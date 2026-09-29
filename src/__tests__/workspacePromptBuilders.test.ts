import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import {
  buildWorkspaceGuidedCreateTaskPrompt,
  prepareGuidedCreateTaskLaunchPrompt,
} from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import {
  buildKanbanInterruptedResumePrompt,
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
} from "../features/kanban/prompts/kanbanHandoffPrompts";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories/index";
import { makeWorkspacePromptTemplate } from "./factories/promptTemplate";

vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
beforeEach(() => {
  vi.mocked(readWorkspacePromptTemplate)
    .mockReset()
    .mockImplementation(async (id) => makeWorkspacePromptTemplate(id));
});

const guidedInput = {
  workspace: makeWorkspaceSummary(),
  now: new Date("2026-09-29T12:00:00Z"),
  intake: {
    idea: "Preserve literal {{idea}}",
    category: "general" as const,
    target: { mode: "new" as const },
  },
};
const resume = { taskId: "T1071", runId: "run-1071" };
const runningResume = { ...resume, cockpitSessionId: 7, rpcSessionId: "rpc-1071" };
const cleanResume = {
  taskId: resume.taskId,
  rpcSessionId: runningResume.rpcSessionId,
  sessionPath: "/fixture/session.jsonl",
};
const builders = [
  {
    id: "epic-assistant",
    build: () =>
      buildWorkspaceEpicAssistantPrompt({
        epic: { id: "E0005", slug: "pivan", path: "/ws/epics/E0005-pivan", statusText: "" },
        workspaceRoot: null,
      }),
  },
  { id: "harness-sync-repair", build: () => buildWorkspaceHarnessSyncRepairPrompt({}) },
  {
    id: "local-harness-check-repair",
    build: () => buildWorkspaceLocalHarnessCheckRepairPrompt({}),
  },
  { id: "guided-create-task", build: () => buildWorkspaceGuidedCreateTaskPrompt(guidedInput) },
  {
    id: "kanban-dispatcher",
    build: () =>
      renderWorkspaceSingleCardDispatcherPrompt({
        task: makeTaskSummary(),
        metadata: null,
        runId: resume.runId,
      }),
  },
  { id: "kanban-preflight-resume", build: () => buildWorkspaceKanbanPreflightResumePrompt(resume) },
  {
    id: "kanban-running-resume",
    build: () => buildWorkspaceKanbanRunningResumePrompt(runningResume),
  },
  {
    id: "kanban-clean-session-resume",
    build: () => buildWorkspaceKanbanCleanSessionResumePrompt(cleanResume),
  },
  {
    id: "kanban-interrupted-resume",
    build: () => buildWorkspaceKanbanInterruptedResumePrompt(resume),
  },
] as const;

describe.each(builders)("$id native template boundary", ({ id, build }) => {
  it("renders source bytes and retains workspace customization", async () => {
    const stock = await build();
    const template = makeWorkspacePromptTemplate(id);
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
      ...template,
      content: `${template.content}\nCustom workspace rule.`,
    });
    expect(await build()).toBe(`${stock}\nCustom workspace rule.`);
    expect(readWorkspacePromptTemplate).toHaveBeenCalledWith(id);
  });
  it("propagates native read failure without a synchronous fallback", async () => {
    const error = new Error("template unavailable");
    vi.mocked(readWorkspacePromptTemplate).mockRejectedValueOnce(error);
    await expect(build()).rejects.toBe(error);
  });
  it.each(["{{unknown}}", "{{broken", "no required placeholders"])(
    "rejects invalid template %s",
    async (content) => {
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
        ...makeWorkspacePromptTemplate(id),
        content,
      });
      await expect(build()).rejects.toThrow();
    },
  );
});

it("preserves clean resume auto-send versus awaiting-input and the live interrupted helper", async () => {
  expect(await buildWorkspaceKanbanPreflightResumePrompt(resume)).toContain(
    "T1071 by opening the linked Pi session for task run run-1071",
  );
  expect(await buildWorkspaceKanbanRunningResumePrompt(runningResume)).toContain(
    "cockpit session 7 / Pi RPC session rpc-1071",
  );
  expect(await buildWorkspaceKanbanCleanSessionResumePrompt(cleanResume)).toContain(
    "sends exactly `resume work`",
  );
  expect(
    await buildWorkspaceKanbanCleanSessionResumePrompt({ ...cleanResume, autoPromptSent: false }),
  ).toContain("awaiting operator input, so the resume button does not auto-send `resume work`");
  expect((await buildWorkspaceKanbanInterruptedResumePrompt(resume)).trim()).toBe(
    buildKanbanInterruptedResumePrompt(resume),
  );
});

it("captures guided time and template before retained image preparation", async () => {
  const prepared = await prepareGuidedCreateTaskLaunchPrompt(guidedInput);
  const image = {
    id: "image-1",
    mimeType: "image/png",
    byteSize: 68,
    tempPath: "/fixture/image.png",
    name: "untrusted.png",
  };
  const rendered = prepared.withImages([image]);
  expect(readWorkspacePromptTemplate).toHaveBeenCalledTimes(1);
  expect(rendered).toContain("2026-09-29T12:00:00.000Z");
  expect(rendered).toContain("Preserve literal {{idea}}");
  expect(rendered).toContain(image.tempPath);
  expect(rendered).not.toContain(image.name);
  expect(rendered).toContain("SHA-256");
  expect(rendered).toContain("broken links BLOCK");
});
