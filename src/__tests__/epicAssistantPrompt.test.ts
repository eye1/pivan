import { describe, expect, it } from "vitest";
import { buildEpicAssistantPrompt } from "../promptTemplates/epicAssistantPrompt";

const epic = {
  id: "E0007",
  slug: "repohub-gui",
  path: "/ws/epics/E0007-repohub-gui",
  statusText: "🟡 In progress",
};

describe("buildEpicAssistantPrompt", () => {
  it("frames epic assistant sessions as advisory/operational first while preserving durable-work gates", () => {
    const prompt = buildEpicAssistantPrompt({ epic, workspaceRoot: "/ws" });

    expect(prompt).toContain("long-lived Pivan epic assistant focused on E0007 — repohub-gui");
    expect(prompt).toContain("advisory and operational companion");
    expect(prompt).toContain("give opinions, compare options, analyze context");
    expect(prompt).toContain(
      "Not every analysis, opinion, status check, or short transient operation needs task artifacts",
    );
    expect(prompt).toContain("urgent blocker work");
    expect(prompt).toContain("Do not bypass ticket boundaries");
    expect(prompt).toContain("worktree, branch, PR, validation, smoke, release-note");
    expect(prompt).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(prompt).toContain("/ws/epics/E0007-repohub-gui/repos.md");
  });
});
