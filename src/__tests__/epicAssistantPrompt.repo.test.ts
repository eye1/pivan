import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it, vi } from "vitest";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { GUIDED_CREATE_TASK_CATEGORIES } from "../features/session-launch/prompts/guidedTaskCreation";
import { parseInteractionMessageParts } from "../features/session-interaction/domain/questionnaire";
import { inferTaskForResumedPiSession } from "../features/session-launch/model/piSessionTaskInference";
import { makeEpicSummary, makeTaskSummary, makeWorkspaceSummary } from "./factories/index";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

const epic = {
  id: "E0007",
  slug: "repohub-gui",
  path: "/ws/epics/E0007-repohub-gui",
  statusText: "🟡 In progress",
};

function prompt() {
  return buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot: "/ws" });
}

function setupQuestionnaire(content: string) {
  const forms = parseInteractionMessageParts(content)?.filter(
    (part) => part.type === "questionnaire",
  );
  expect(forms).toHaveLength(1);
  expect(forms?.[0]?.payload.confirmation).toBeUndefined();
  return forms![0]!.payload.questions;
}

describe("buildWorkspaceEpicAssistantPrompt", () => {
  it("renders the selected epic context", async () => {
    const text = await prompt();
    const epicFiles = [
      ["epic.md", "An assistant can report against the wrong epic"],
      ["repos.json", "Source investigation loses the repository router"],
      ["notes.md", "Ideas can be recorded in operational state"],
      ["trace.md", "Operational history can be recorded in the ideas file"],
    ] as const;
    for (const [file, failure] of epicFiles)
      expect(text, failure).toContain(`${epic.path}/${file}`);
    expect(text).toContain(epic.id);
    expect(text).toContain(epic.slug);
    expect(text).toContain("/ws");
    expect(text).not.toMatch(/{{|}}/);
  });

  it("returns the composed prompt bytes when no template is selected", async () => {
    const substitutions: Record<string, string> = {
      epicId: epic.id,
      epicSlug: epic.slug,
      epicPath: epic.path,
      epicStatus: epic.statusText,
      workspaceRoot: "/ws",
      reposPath: `${epic.path}/repos.json`,
      focus: `${epic.id} — ${epic.slug}`,
    };
    const fill = (id: "epic-assistant" | "epic-assistant-epic-context") =>
      bundledPrompt(id).content.replace(/{{(\w+)}}/g, (_, key: string) => substitutions[key]);
    substitutions.epicContext = fill("epic-assistant-epic-context").trimEnd();
    expect(await prompt()).toBe(fill("epic-assistant"));
  });

  it("shapes an idea without an epic and names the command that attaches one", async () => {
    const text = await buildWorkspaceEpicAssistantPrompt({ workspaceRoot: "/ws" });
    expect(text.startsWith("You are a long-lived Pivan epic assistant focused on ")).toBe(true);
    expect(text).toContain("pivan-harness session-epic");
    expect(text).toContain("/ws");
    expect(text).not.toMatch(/{{|}}|epics\/E\d{4}-repohub/);
  });

  it("appends local guidance literally, without changing Resume inference", async () => {
    const task = makeTaskSummary({ id: "T0001", path: `${epic.path}/T0001-fixture` });
    const workspace = makeWorkspaceSummary({
      root: "/ws",
      epics: [makeEpicSummary({ ...epic, tasks: [task] })],
    });
    const relativePath = "epics/E0007-repohub-gui/assistant-templates/example.md";
    const guidance = `Review ${task.path}\n\n\`\`\`\`text\n{{epicId}}\n\`\`\`\``;
    const assistantTemplate = {
      id: "assistant:E0007:example",
      name: "Example",
      description: "Review an epic",
      workspaceRoot: workspace.root,
      epicId: epic.id,
      relativePath,
      guidance,
    } as const;
    const text = await buildWorkspaceEpicAssistantPrompt({
      epic,
      workspaceRoot: workspace.root,
      assistantTemplate,
    });
    expect(text.startsWith(await prompt())).toBe(true);
    expect(text).toContain(`Template guidance: Example (${assistantTemplate.id}, ${relativePath})`);
    expect(text).toContain(["`````text", guidance, "`````"].join("\n"));
    expect(
      inferTaskForResumedPiSession({
        workspace,
        session: { label: task.id },
        entries: [{ type: "initial-prompt", source: "manual", text, ts: 1, taskPath: task.path }],
      }),
    ).toBeNull();
    await expect(
      buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot: "/other", assistantTemplate }),
    ).rejects.toThrow(/no longer available/);
  });

  it.each([
    ["builtin:coordinator", "Coordinator", "coordinator-assistant", ["goal"]],
    [
      "builtin:improvement-coordinator",
      "Improvement coordinator",
      "improvement-coordinator-assistant",
      ["runMode", "taskTypes", "focus"],
    ],
  ] as const)(
    "appends %s with only its run questions and the shared setup guidance",
    async (assistantTemplate, name, promptId, scopeQuestionIds) => {
      const asset = bundledPrompt(promptId);
      const text = await buildWorkspaceEpicAssistantPrompt({
        epic,
        workspaceRoot: "/ws",
        assistantTemplate,
      });
      const base = await prompt();
      expect(text.startsWith(base)).toBe(true);
      const added = text.slice(base.length);
      expect(added).toContain(
        `Template guidance: ${name} (${assistantTemplate}, ${asset.relativePath})`,
      );
      const guidance = added.match(/````text\n([\s\S]*)\n````\n$/)?.[1];
      expect(guidance).toBeDefined();
      expect(guidance).toContain(bundledPrompt("coordinator-setup").content.trimEnd());
      expect(setupQuestionnaire(guidance!).map(({ id }) => id)).toEqual(scopeQuestionIds);
    },
  );

  it("lets the operator choose a Coordinator run mode or supply their own", () => {
    const [opening] = setupQuestionnaire(bundledPrompt("coordinator-assistant").content);
    expect(opening?.options.map(({ value }) => value)).toEqual([
      "fixed-idea",
      "develop-together",
      "day-to-day",
    ]);
    expect(opening?.allowOther).toBe(true);
  });

  it("offers direct first as one run mode and All types alongside exactly the built-in types", () => {
    const [mode, types] = setupQuestionnaire(
      bundledPrompt("improvement-coordinator-assistant").content,
    );
    expect(mode?.multiSelect).not.toBe(true);
    expect(mode?.allowOther).not.toBe(true);
    expect(mode?.options.map(({ value }) => value)).toEqual(["direct", "analyse-first"]);
    expect(types?.multiSelect).toBe(true);
    expect(types?.allowOther).not.toBe(true);
    expect(types?.options).toEqual([
      { value: "all", label: "All types" },
      ...GUIDED_CREATE_TASK_CATEGORIES.map(({ id, label }) => ({ value: id, label })),
    ]);
  });
});
