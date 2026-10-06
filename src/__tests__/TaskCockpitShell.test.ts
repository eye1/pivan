import { describe, expect, it } from "vitest";
import {
  makeTaskArtifactTab,
  resolveActiveCockpitTab,
  visibleCockpitTabs,
} from "../features/cockpit/domain/taskCockpitShell";

describe("Task Cockpit shell helpers", () => {
  it("keeps Tech Spec hidden and falls back to Session when unreadable", () => {
    expect(visibleCockpitTabs(false).map((tab) => tab.label)).toEqual([
      "Session",
      "General",
      "Plan",
      "Checklist",
      "Trace",
      "Friction",
      "Smoke",
      "Diff",
      "Git",
      "AI Trace",
      "Details",
    ]);
    expect(resolveActiveCockpitTab("tech-spec", false)).toBe("session");
  });

  it.each([false, true])(
    "preserves Smoke identity, icon, order and selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(hasReadableTechSpec);
      const frictionIndex = tabs.findIndex((tab) => tab.id === "friction");
      expect(tabs[frictionIndex + 1]).toEqual({
        id: "smoke-screenshots",
        label: "Smoke",
        icon: "📷",
      });
      expect(tabs[frictionIndex + 2].id).toBe("diff");
      expect(resolveActiveCockpitTab("smoke-screenshots", hasReadableTechSpec)).toBe(
        "smoke-screenshots",
      );
    },
  );

  it("preserves the artifact OpenTab shape used by cockpit markdown panes", () => {
    expect(
      makeTaskArtifactTab("task-cockpit-plan", "/ws/T0001/plan.md", "# Plan", "plan.md"),
    ).toMatchObject({
      id: "task-cockpit-plan:/ws/T0001/plan.md",
      path: "/ws/T0001/plan.md",
      name: "plan.md",
      content: "# Plan",
      savedContent: "# Plan",
      language: "markdown",
      isMarkdown: true,
      isReadOnly: true,
      kind: "task-artifact",
    });
  });
});
