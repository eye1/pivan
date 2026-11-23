import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it } from "vitest";
import { buildEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";

// Structure and routing contracts for the epic assistant (T1736, T1767); wording lives in the asset.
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
    expect(text).toContain("/ws/epics/E0007-repohub-gui/repos.json");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/notes.md");
    expect(text).not.toMatch(/{{|}}/);
  });

  it("orders task decisions: operate first, ask before development, delegate creation", () => {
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
    // Step 6 may offer a prepared change, but only on confirmation.
    expect(section).toMatch(/offer to prepare its content[\s\S]*only after the operator confirms/);
    expect(section).toContain("building, testing and CI belong to that task");
    expect(text).toContain("preparation, not Start");
  });

  it("routes boundaries to their owners and keeps review links clickable", () => {
    const text = prompt();
    for (const route of [
      "AGENTS → Ticket boundary",
      "`task/task-lifecycle.md` → Create a new task",
      "`task/kanban-stages.md`",
      "`task` → Repo-changing execution",
    ]) {
      expect(text).toContain(route);
    }
    expect(text).toContain("[epic.md](epics/E0008-not-another-bible-app/epic.md)");
  });

  it("defers the operational boundary to AGENTS instead of restating task triggers (T1767)", () => {
    const text = prompt();
    const section = text.split("## When a task is needed")[1].split("## Epic context")[0];
    // Operations proceed in step 1; the ask in step 3 is about development, not durability.
    const [first, , third] = section.split(/^\d\. /m).slice(1);
    expect(first).toContain("requested bounded operations need no task");
    expect(first).toContain("AGENTS → Ticket boundary");
    expect(third).toContain("development");
    // Retired competing triggers: trackedness, durability and a blanket workspace task rule.
    expect(text).not.toMatch(/tracked change|durable|owning task|non-code/i);
  });
});
