import { describe, expect, it } from "vitest";
import { buildEpicAssistantPrompt } from "../promptTemplates/epicAssistantPrompt";

const epic = {
  id: "E0007",
  slug: "repohub-gui",
  path: "/ws/epics/E0007-repohub-gui",
  statusText: "🟡 In progress",
};

function prompt() {
  return buildEpicAssistantPrompt({ epic, workspaceRoot: "/ws" });
}

describe("buildEpicAssistantPrompt", () => {
  it("frames epic assistant sessions as advisory/operational first while preserving selected epic context", () => {
    const text = prompt();

    expect(text).toContain("long-lived Pivan epic assistant focused on E0007 — repohub-gui");
    expect(text).toContain("advisory and operational companion");
    expect(text).toContain("give opinions, compare options, analyze context");
    expect(text).toContain("Selected epic context:");
    expect(text).toContain("Workspace root: /ws");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/repos.md");
  });

  it("orders task-creation decisions around proceeding first for bounded operational/read-only work", () => {
    const text = prompt();

    const proceedIndex = text.indexOf("Proceed without creating or activating a task");
    const noInferenceIndex = text.indexOf(
      "Operational/read-only requests do not imply or authorize task creation",
    );
    const askIndex = text.indexOf(
      "If a request may require durable work but does not explicitly ask for a task",
    );
    const explicitTaskIndex = text.indexOf("If the operator explicitly asks to create a task");
    const discoveredIndex = text.indexOf(
      "If a lightweight operational investigation discovers a durable follow-up",
    );

    expect(proceedIndex).toBeGreaterThan(-1);
    expect(noInferenceIndex).toBeGreaterThan(proceedIndex);
    expect(askIndex).toBeGreaterThan(noInferenceIndex);
    expect(explicitTaskIndex).toBeGreaterThan(askIndex);
    expect(discoveredIndex).toBeGreaterThan(explicitTaskIndex);
    expect(text).toContain("Do not create task files while waiting for that answer");
    expect(text).toContain("Do not infer permission to create a task from urgency");
  });

  it("includes representative proceed, ask-before-task, and explicit task examples", () => {
    const text = prompt();

    for (const example of [
      "Check production logs for errors",
      "Analyze why this happened without making changes",
      "Review the current epic status",
      "Investigate and summarize the findings in the conversation",
    ]) {
      expect(text).toContain(example);
    }

    for (const example of [
      "Fix this issue",
      "Implement the recommendation",
      "Update source/config/docs",
      "Produce a persistent report",
    ]) {
      expect(text).toContain(example);
    }

    expect(text).toContain("Create a task to fix this issue");
    expect(text).toContain("an operator request naming an existing task");
  });

  it("keeps durable-work and safety gates explicit despite the operational fast path", () => {
    const text = prompt();

    expect(text).toContain("Do not bypass ticket boundaries");
    expect(text).toContain("worktree, branch, PR, validation, smoke, release-note");
    expect(text).toContain("protected-branch");
    expect(text).toContain("failed-guardrail");
    expect(text).toContain("deploy/release");
    expect(text).toContain("operator gates");
    expect(text).toContain("read that task's active checklist, plan, and trace");
  });
});
