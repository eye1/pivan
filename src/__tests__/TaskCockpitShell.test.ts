import { describe, expect, it } from "vitest";
import {
  makeTaskArtifactTab,
  resolveActiveCockpitTab,
  visibleCockpitTabs,
} from "../features/cockpit/domain/taskCockpitShell";

describe("Task Cockpit shell helpers", () => {
  it.each([false, true])(
    "limits unassigned sessions regardless of cached Tech Spec: %s",
    (readable) => {
      expect(visibleCockpitTabs(readable, false).map((tab) => tab.id)).toEqual([
        "session",
        "general",
        "diff",
        "ai",
      ]);
      for (const panel of [
        "plan",
        "tech-spec",
        "checklist",
        "trace",
        "friction",
        "smoke-screenshots",
        "git",
        "details",
        "unknown",
        null,
      ]) {
        expect(resolveActiveCockpitTab(panel, readable, false)).toBe("session");
      }
      for (const panel of ["session", "general", "diff", "ai"]) {
        expect(resolveActiveCockpitTab(panel, readable, false)).toBe(panel);
      }
    },
  );
  it("keeps Tech Spec hidden and falls back to Session when unreadable", () => {
    expect(visibleCockpitTabs(false, true).map((tab) => tab.label)).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Trace",
      "Friction",
      "Smoke",
      "Diff",
      "Git",
      "Debug",
      "Details",
    ]);
    expect(resolveActiveCockpitTab("tech-spec", false, true)).toBe("session");
  });

  it.each([false, true])(
    "preserves Smoke identity, icon, order and selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(hasReadableTechSpec, true);
      const frictionIndex = tabs.findIndex((tab) => tab.id === "friction");
      expect(tabs[frictionIndex + 1]).toEqual({
        id: "smoke-screenshots",
        label: "Smoke",
        icon: "📷",
      });
      expect(tabs[frictionIndex + 2].id).toBe("diff");
      expect(resolveActiveCockpitTab("smoke-screenshots", hasReadableTechSpec, true)).toBe(
        "smoke-screenshots",
      );
    },
  );

  it.each([false, true])(
    "preserves Indicators identity, icon, order and saved selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(hasReadableTechSpec, true);
      expect(tabs[0].id).toBe("session");
      expect(tabs[1]).toEqual({ id: "general", label: "Indicators", icon: "📊" });
      expect(tabs[2].id).toBe("plan");
      expect(tabs.find((tab) => tab.id === "trace")?.icon).toBe("🕘");
      expect(resolveActiveCockpitTab("general", hasReadableTechSpec, true)).toBe("general");
      expect(resolveActiveCockpitTab("unknown", hasReadableTechSpec, true)).toBe("session");
      expect(resolveActiveCockpitTab("indicators", hasReadableTechSpec, true)).toBe("session");
      expect(resolveActiveCockpitTab("debug", hasReadableTechSpec, true)).toBe("session");
    },
  );

  it.each([false, true])(
    "preserves Debug identity, icon, order and selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(hasReadableTechSpec, true);
      const gitIndex = tabs.findIndex((tab) => tab.id === "git");
      expect(tabs[gitIndex + 1]).toEqual({ id: "ai", label: "Debug", icon: "🔍" });
      expect(tabs[gitIndex + 2].id).toBe("details");
      expect(resolveActiveCockpitTab("ai", hasReadableTechSpec, true)).toBe("ai");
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
