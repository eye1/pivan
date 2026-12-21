import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it, vi } from "vitest";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";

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
});
