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
      "Read .claude/commands/rh-task.md and .claude/commands/rh-task-new.md",
    );
    expect(prompt).toContain(
      "Check the selected epic's current tasks for duplicate or overlapping work",
    );
    expect(prompt).toContain("Prefer the pi.dev questionnaire add-on only when it is available");
    expect(prompt).toContain("extension UI custom() is not available");
    expect(prompt).toContain("fall back to normal RPC-supported input/select/confirm questions");
    expect(prompt).toContain("Ask for explicit operator confirmation before creating files");
    expect(prompt).toContain("T221-guided-create-task-ux");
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
