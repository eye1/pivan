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
    expect(text).toContain("long-lived Pivan epic assistant focused on E0007 — repohub-gui");
    expect(text).toContain("## Epic context");
    expect(text).toContain("Workspace root: /ws");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/repos.json");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/notes.md");
    expect(text).toContain("/ws/epics/E0007-repohub-gui/trace.md");
    expect(text).not.toMatch(/{{|}}/);
  });

  it("limits notes to ideas and points to the epic skill for the trace rule", async () => {
    const text = await prompt();
    expect(text).toMatch(/notes\.md holds free-form ideas only/);
    expect(text).toContain("`epic` skill → Epic trace");
    expect(text).not.toMatch(/checkpoint[^.]*--note/i);
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096);
  });

  it("orders task decisions: operate first, ask before development, delegate creation", async () => {
    const text = await prompt();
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
    expect(section).toContain("Include a proposed `slug` when possible");
    expect(section).toContain("read its checklist, plan and trace");
    const handoff = section.split("\n6. ")[1];
    expect(handoff).toContain("For settled work, offer the eligible handoff choices");
    expect(handoff).toContain("prepared implementation, a precise implementation plan, or both");
    expect(handoff).toContain("`task/task-create.md` → Prepared change, bookkeeping delivery");
    expect(handoff).toContain("only after the operator confirms the choice for this change");
    expect(handoff).toContain("Building, testing and CI belong to the task");
    expect(text).toContain("preparation, not Start");
  });

  it("routes boundaries to their owners and keeps review links clickable", async () => {
    const text = await prompt();
    for (const route of [
      "AGENTS → Ticket boundary",
      "`task/task-create.md` → Create a new task",
      "`task/kanban-stages.md`",
      "`task` → Repo-changing execution",
    ]) {
      expect(text).toContain(route);
    }
    expect(text).toContain("[epic.md](epics/E0008-not-another-bible-app/epic.md)");
  });

  it("defers the operational boundary to AGENTS instead of restating task triggers (T1767)", async () => {
    const text = await prompt();
    const section = text.split("## When a task is needed")[1].split("## Epic context")[0];
    const [first, , third] = section.split(/^\d\. /m).slice(1);
    expect(first).toContain("requested bounded operations need no task");
    expect(first).toContain("AGENTS → Ticket boundary");
    expect(third).toContain("development");
    expect(text).not.toMatch(/tracked change|durable|owning task|non-code/i);
  });
});
