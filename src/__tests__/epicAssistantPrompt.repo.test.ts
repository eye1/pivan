import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it, vi } from "vitest";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { COORDINATOR_TEMPLATE_ID } from "../features/session-launch/domain/epicAssistantTemplates";
import { parsePivanQuestionnaireMessageParts } from "../features/session-interaction/domain/questionnaire";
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

  it("returns the original prompt bytes when no template is selected", async () => {
    const raw = bundledPrompt("epic-assistant").content;
    const substitutions: Record<string, string> = {
      epicId: epic.id,
      epicSlug: epic.slug,
      epicPath: epic.path,
      epicStatus: epic.statusText,
      workspaceRoot: "/ws",
      reposPath: `${epic.path}/repos.json`,
    };
    expect(await prompt()).toBe(raw.replace(/{{(\w+)}}/g, (_, key: string) => substitutions[key]));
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

  it("loads Coordinator and its first reply example renders one seven-question form", async () => {
    const asset = bundledPrompt("coordinator-assistant");
    const forms =
      parsePivanQuestionnaireMessageParts(asset.content)?.filter(
        (part) => part.type === "questionnaire",
      ) ?? [];
    expect(forms).toHaveLength(1);
    expect(forms[0]?.payload.questions.map(({ id }) => id)).toEqual([
      "goal",
      "planningModel",
      "implementationModel",
      "escalationModel",
      "parallelLimit",
      "friction",
      "stopConditions",
    ]);
    expect(forms[0]?.payload.confirmation).toBeUndefined();
    const text = await buildWorkspaceEpicAssistantPrompt({
      epic,
      workspaceRoot: "/ws",
      assistantTemplate: COORDINATOR_TEMPLATE_ID,
    });
    expect(text.startsWith(await prompt())).toBe(true);
    expect(text).toContain(
      `Template guidance: Coordinator (${COORDINATOR_TEMPLATE_ID}, ${asset.relativePath})`,
    );
    expect(text).toContain(asset.content);
  });
});
