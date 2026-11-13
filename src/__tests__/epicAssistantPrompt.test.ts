import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it } from "vitest";
import { buildEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";

// Structure and routing contracts for the epic assistant (T1736); wording lives in the asset.
const epic = {
  id: "E0007",
  slug: "repohub-gui",
  path: "/ws/epics/E0007-repohub-gui",
  statusText: "🟡 In progress",
};

function prompt() {
  return buildEpicAssistantPrompt(bundledPrompt("epic-assistant"), { epic, workspaceRoot: "/ws" });
}

describe("buildEpicAssistantPrompt", () => {
  it("renders the selected epic context", () => {
    const text = prompt();
    expect(text).toContain("long-lived Pivan epic assistant focused on E0007 — repohub-gui");
    expect(text).toContain("## Epic context");
    expect(text).toContain("Workspace root: /ws");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/repos.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/notes.md");
    expect(text).not.toMatch(/{{|}}/);
  });

  it("orders task decisions: proceed for read-only work, ask before durable work, delegate creation", () => {
    const text = prompt();
    const section = text.split("## When a task is needed")[1].split("## Epic context")[0];
    const steps = [...section.matchAll(/^(\d)\. /gm)].map(([, n]) => Number(n));
    expect(steps).toEqual([1, 2, 3, 4, 5, 6]);
    const at = (needle: string) => section.indexOf(needle);
    expect(at("need no task")).toBeGreaterThan(-1);
    expect(at("never imply permission to create a task")).toBeGreaterThan(at("need no task"));
    expect(at("Create nothing while waiting")).toBeGreaterThan(
      at("never imply permission to create a task"),
    );
    expect(at("pivan-harness task-create-session --input <JSON-file>")).toBeGreaterThan(
      at("Create nothing while waiting"),
    );
    expect(section).toContain("read its checklist, plan and trace");
    expect(text).toContain("preparation, not Start");
  });

  it("routes boundaries to their owners and keeps review links clickable", () => {
    const text = prompt();
    for (const route of [
      "AGENTS → Ticket boundary",
      "`rh-task/task-lifecycle.md` → Create a new task",
      "`rh-task/kanban-stages.md`",
      "`rh-task` → Repo-changing execution",
    ]) {
      expect(text).toContain(route);
    }
    expect(text).toContain("[epic.md](epics/E0008-not-another-bible-app/epic.md)");
    expect(text).toContain("need an owning task but not an app/source PR");
  });
});
