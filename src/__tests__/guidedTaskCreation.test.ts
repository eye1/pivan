import { describe, expect, it } from "vitest";
import {
  buildGuidedCreateTaskPrompt,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";

const workspace: WorkspaceSummary = {
  root: "/workspace",
  repos: [],
  epics: [
    {
      id: "E0007",
      slug: "repohub-gui",
      path: "/workspace/epics/E0007-repohub-gui",
      statusText: "🟡 In progress",
      tasks: [
        {
          id: "T221",
          slug: "guided-create-task-ux",
          path: "/workspace/epics/E0007-repohub-gui/T221-guided-create-task-ux",
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "🟡 In progress",
          progressText: "10%",
          progressPercent: 10,
          goalText: "Add guided task creation.",
          lock: null,
        },
      ],
    },
    {
      id: "E9998",
      slug: "unrelated-epic",
      path: "/workspace/epics/E9998-unrelated-epic",
      statusText: "🟡 Not started",
      tasks: [
        {
          id: "T999",
          slug: "unrelated-task-noise",
          path: "/workspace/epics/E9998-unrelated-epic/T999-unrelated-task-noise",
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "🟡 Not started",
          progressText: "0%",
          progressPercent: 0,
          goalText: "This should not be embedded in guided prompt context.",
          lock: null,
        },
      ],
    },
  ],
};

describe("guided task creation prompt", () => {
  it("validates idea and existing epic selection", () => {
    const intake: GuidedCreateTaskIntake = {
      idea: "   ",
      target: { mode: "existing", epicId: "E9999" },
    };

    expect(validateGuidedCreateTaskIntake(intake, workspace).errors).toEqual([
      "Describe the task idea before starting clarification.",
      "Selected epic E9999 is not in the current workspace summary.",
    ]);
  });

  it("builds an existing-epic prompt with canonical reads, duplicate check, and questionnaire fallback", () => {
    const prompt = buildGuidedCreateTaskPrompt({
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add an easier way to create RepoHub tasks from rough ideas.",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Existing epic E0007-repohub-gui");
    expect(prompt).toContain(
      "Compact workspace context (intentionally not a full epic/task listing)",
    );
    expect(prompt).toContain("Epic count: 2");
    expect(prompt).toContain("Current task count: 1");
    expect(prompt).toContain("Read for task lookup: /workspace/epics/E0007-repohub-gui/INDEX.md");
    expect(prompt).toContain(
      "Read .claude/commands/rh-task.md and .claude/commands/rh-task-new.md",
    );
    expect(prompt).toContain(
      "Check the selected epic's current tasks for duplicate or overlapping work",
    );
    expect(prompt).toContain("Prefer the pi.dev questionnaire add-on/tool");
    expect(prompt).toContain("renders questionnaire tool calls as an in-session widget");
    expect(prompt).toContain("fall back to RPC-supported input/select/confirm questions");
    expect(prompt).toContain("do not immediately duplicate the same questions inline");
    expect(prompt).toContain('wait for a "Questionnaire answers:" user message');
    expect(prompt).toContain("Ask for explicit operator confirmation before creating files");
    expect(prompt).not.toContain("T221-guided-create-task-ux");
    expect(prompt).not.toContain("unrelated-epic");
    expect(prompt).not.toContain("T999-unrelated-task-noise");
  });

  it("builds a new-epic prompt as a blocked handoff unless canonical epic creation is available", () => {
    const prompt = buildGuidedCreateTaskPrompt({
      workspace,
      intake: {
        idea: "Start a new automation initiative.",
        target: { mode: "new", proposedEpicName: "Automation research" },
      },
    });

    expect(prompt).toContain("New epic intent");
    expect(prompt).toContain("Proposed epic name: Automation research");
    expect(prompt).toContain("the GUI does not directly create new epics");
    expect(prompt).toContain("Do not silently invent an epic folder");
  });
});
