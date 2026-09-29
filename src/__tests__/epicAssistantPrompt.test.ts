import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { makeWorkspacePromptTemplate } from "./factories/promptTemplate";

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async (id) => makeWorkspacePromptTemplate(id)),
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
  it("frames epic assistant sessions as advisory/operational first while preserving selected epic context", async () => {
    const text = await prompt();

    expect(text).toContain("long-lived Pivan epic assistant focused on E0007 — repohub-gui");
    expect(text).toContain("advisory and operational companion");
    expect(text).toContain("give opinions, compare options, analyze context");
    expect(text).toContain("Selected epic context:");
    expect(text).toContain("Workspace root: /ws");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/repos.md");
    expect(text).toContain("Epic notes: /ws/epics/E0007-repohub-gui/notes.md");
  });

  it("orders task-creation decisions around proceeding first for bounded operational/read-only work", async () => {
    const text = await prompt();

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

  it("renders explicit fallback values for unavailable workspace and epic status", async () => {
    const text = await buildWorkspaceEpicAssistantPrompt({
      epic: { ...epic, statusText: "" },
      workspaceRoot: null,
    });
    expect(text).toContain("Workspace root: not loaded");
    expect(text).toContain("Epic status: unknown");
    expect(text).not.toContain("{{");
  });

  it("requires clickable Markdown review links in handoffs", async () => {
    const text = await prompt();

    expect(text).toContain("Review and handoff links:");
    expect(text).toContain("created/updated/reviewable files or artifacts");
    expect(text).toContain("giving review instructions");
    expect(text).toContain("finalizing/closing work");
    expect(text).toContain("clickable Markdown links");
    expect(text).toContain("[epic.md](epics/E0008-not-another-bible-app/epic.md)");
    expect(text).toContain("Do not rely only on inline-code file paths as the review affordance");
  });

  it("distinguishes workspace-only task-required changes from app/source PR work", async () => {
    const text = await prompt();

    expect(text).toContain("Keep visible process copy concise and action-oriented");
    expect(text).toContain("Workspace-vs-source PR boundary:");
    expect(text).toContain("Workspace-only tracked changes in Pivan epic/task/index/policy files");
    expect(text).toContain("require an owning task before editing durable state");
    expect(text).toContain("do not claim or imply that an app/source PR is required by default");
    expect(text).toContain("for those workspace-only changes");
  });

  it("preserves app/source repository PR and validation policy", async () => {
    const text = await prompt();

    expect(text).toContain("For Pivan app/source repository changes");
    expect(text).toContain("including source, repo docs, config, workflows, scaffold templates");
    expect(text).toContain("task-scoped worktree/feature branch");
    expect(text).toContain(
      "validation, smoke, release-note decision, PR, CI/check, and cleanup flow",
    );
  });

  it("keeps durable-work and safety gates explicit despite the operational fast path", async () => {
    const text = await prompt();

    expect(text).toContain("Do not bypass ticket boundaries");
    expect(text).toContain("source-repo worktree, branch, PR, validation, smoke, release-note");
    expect(text).toContain("protected-branch");
    expect(text).toContain("failed-guardrail");
    expect(text).toContain("deploy/release");
    expect(text).toContain("operator gates");
    expect(text).toContain("read that task's active checklist, plan, and trace");
  });

  it("preserves scaffold epic-assistant policy through workspace rendering", async () => {
    const text = await prompt();
    const scaffold = readFileSync(
      join(process.cwd(), "src-tauri/workspace-scaffold/.agents/prompts/epic-assistant.md"),
      "utf8",
    );

    for (const phrase of [
      "shared free-form Markdown for possible future ideas",
      "Read notes only when relevant or requested, not automatically at session startup",
      "Missing or empty notes are harmless; no backfill is implied",
      "Requested assistant edits to notes require an owning task under the existing ticket boundary",
      "Ideas are not authorization to create or execute tasks",
      "Keep visible process copy concise and action-oriented",
      "Review and handoff links:",
      "created/updated/reviewable files or artifacts",
      "clickable Markdown links such as [epic.md](epics/E0008-not-another-bible-app/epic.md)",
      "Do not rely only on inline-code file paths as the review affordance",
      "Workspace-vs-source PR boundary:",
      "Workspace-only tracked changes in Pivan epic/task/index/policy files",
      "do not claim or imply that an app/source PR is required by default",
      "For Pivan app/source repository changes",
      "task-scoped worktree/feature branch",
      "validation, smoke, release-note decision, PR, CI/check, and cleanup flow",
      "Preserve source-repo worktree, branch, PR, validation, smoke, release-note",
    ]) {
      expect(text).toContain(phrase);
      expect(scaffold).toContain(phrase);
    }
  });
});
