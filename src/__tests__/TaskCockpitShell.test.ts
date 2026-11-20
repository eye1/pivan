import { describe, expect, it } from "vitest";
import {
  deriveCockpitTabAvailability,
  makeTaskArtifactTab,
  resolveActiveCockpitTab,
  visibleCockpitTabs,
  type CockpitContentState,
  type CockpitTabAvailability,
} from "../features/cockpit/domain/taskCockpitShell";

const everything = (techSpec: boolean): CockpitTabAvailability => ({
  techSpec,
  friction: true,
  smoke: true,
});

describe("Task Cockpit shell helpers", () => {
  it.each([false, true])(
    "limits unassigned sessions regardless of cached Tech Spec: %s",
    (readable) => {
      expect(visibleCockpitTabs(everything(readable), false).map((tab) => tab.id)).toEqual([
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
        expect(resolveActiveCockpitTab(panel, everything(readable), false)).toBe("session");
      }
      for (const panel of ["session", "general", "diff", "ai"]) {
        expect(resolveActiveCockpitTab(panel, everything(readable), false)).toBe(panel);
      }
    },
  );
  it("keeps Tech Spec hidden and falls back to Session when unreadable", () => {
    expect(visibleCockpitTabs(everything(false), true).map((tab) => tab.label)).toEqual([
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
    expect(resolveActiveCockpitTab("tech-spec", everything(false), true)).toBe("session");
  });

  it.each([false, true])(
    "preserves Smoke identity, icon, order and selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(everything(hasReadableTechSpec), true);
      const frictionIndex = tabs.findIndex((tab) => tab.id === "friction");
      expect(tabs[frictionIndex + 1]).toEqual({
        id: "smoke-screenshots",
        label: "Smoke",
        icon: "📷",
      });
      expect(tabs[frictionIndex + 2].id).toBe("diff");
      expect(
        resolveActiveCockpitTab("smoke-screenshots", everything(hasReadableTechSpec), true),
      ).toBe("smoke-screenshots");
    },
  );

  it.each([false, true])(
    "preserves Indicators identity, icon, order and saved selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(everything(hasReadableTechSpec), true);
      expect(tabs[0].id).toBe("session");
      expect(tabs[1]).toEqual({ id: "general", label: "Indicators", icon: "📊" });
      expect(tabs[2].id).toBe("plan");
      expect(tabs.find((tab) => tab.id === "trace")?.icon).toBe("🕘");
      expect(resolveActiveCockpitTab("general", everything(hasReadableTechSpec), true)).toBe(
        "general",
      );
      expect(resolveActiveCockpitTab("unknown", everything(hasReadableTechSpec), true)).toBe(
        "session",
      );
      expect(resolveActiveCockpitTab("indicators", everything(hasReadableTechSpec), true)).toBe(
        "session",
      );
      expect(resolveActiveCockpitTab("debug", everything(hasReadableTechSpec), true)).toBe(
        "session",
      );
    },
  );

  it.each([false, true])(
    "preserves Debug identity, icon, order and selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const tabs = visibleCockpitTabs(everything(hasReadableTechSpec), true);
      const gitIndex = tabs.findIndex((tab) => tab.id === "git");
      expect(tabs[gitIndex + 1]).toEqual({ id: "ai", label: "Debug", icon: "🔍" });
      expect(tabs[gitIndex + 2].id).toBe("details");
      expect(resolveActiveCockpitTab("ai", everything(hasReadableTechSpec), true)).toBe("ai");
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

describe("Friction and Smoke availability", () => {
  const labels = (availability: CockpitTabAvailability, assigned = true) =>
    visibleCockpitTabs(availability, assigned).map((tab) => tab.label);

  it.each([
    [true, true, ["Friction", "Smoke"]],
    [true, false, ["Friction"]],
    [false, true, ["Smoke"]],
    [false, false, []],
  ])("shows only tabs with content (friction=%s, smoke=%s)", (friction, smoke, shown) => {
    const rail = labels({ techSpec: false, friction, smoke });
    expect(rail.filter((label) => label === "Friction" || label === "Smoke")).toEqual(shown);
    // Every other tab and the order stay as they were.
    expect(rail.filter((label) => label !== "Friction" && label !== "Smoke")).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Trace",
      "Diff",
      "Git",
      "Debug",
      "Details",
    ]);
  });

  it("never adds Friction or Smoke to the unassigned set", () => {
    expect(labels(everything(true), false)).toEqual(["Session", "Indicators", "Diff", "Debug"]);
  });

  it.each(["friction", "smoke-screenshots"])(
    "falls back to Session when the stored %s tab is hidden, and returns when it reappears",
    (stored) => {
      const hidden = { techSpec: true, friction: false, smoke: false };
      expect(resolveActiveCockpitTab(stored, hidden, true)).toBe("session");
      // The stored selection is an input, never rewritten: the same value resolves again.
      expect(resolveActiveCockpitTab(stored, everything(true), true)).toBe(stored);
    },
  );

  it("keeps a hidden Friction tab from affecting the other stored tabs", () => {
    const hidden = { techSpec: true, friction: false, smoke: false };
    for (const panel of ["plan", "checklist", "trace", "diff", "git", "ai", "details", "general"])
      expect(resolveActiveCockpitTab(panel, hidden, true)).toBe(panel);
  });

  describe("deriveCockpitTabAvailability", () => {
    const derive = (
      activePanel: string | null,
      friction: CockpitContentState,
      smoke: CockpitContentState,
    ) => deriveCockpitTabAvailability({ activePanel, hasReadableTechSpec: true, friction, smoke });

    it("hides known-empty sources, even while their tab is stored as selected", () => {
      expect(derive("friction", "empty", "empty")).toEqual({
        techSpec: true,
        friction: false,
        smoke: false,
      });
      expect(derive("smoke-screenshots", "empty", "empty").smoke).toBe(false);
    });

    it("keeps an unknown source only for the tab the operator is viewing", () => {
      expect(derive("friction", "unknown", "unknown")).toMatchObject({
        friction: true,
        smoke: false,
      });
      expect(derive("smoke-screenshots", "unknown", "unknown")).toMatchObject({
        friction: false,
        smoke: true,
      });
      expect(derive("plan", "unknown", "unknown")).toMatchObject({
        friction: false,
        smoke: false,
      });
    });

    it("shows sources with content regardless of selection", () => {
      expect(derive("plan", "has-content", "has-content")).toMatchObject({
        friction: true,
        smoke: true,
      });
    });

    it("does not eject a viewing operator while a source is unknown", () => {
      const availability = derive("friction", "unknown", "unknown");
      expect(resolveActiveCockpitTab("friction", availability, true)).toBe("friction");
    });
  });
});
