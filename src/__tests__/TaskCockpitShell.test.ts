import { describe, expect, it } from "vitest";
import {
  deriveCockpitTabAvailability,
  makeTaskArtifactTab,
  resolveActiveCockpitTab,
  visibleCockpitTabs,
  type CockpitContentState,
  type CockpitTabAvailability,
} from "../features/cockpit/domain/taskCockpitShell";
import { taskHasRecordedFeatureBranch } from "../features/git/domain/taskGitState";
import type { KanbanMetadata, KanbanRepository } from "../shared/kanban";

const everything = (techSpec: boolean): CockpitTabAvailability => ({
  techSpec,
  friction: true,
  smoke: true,
  git: true,
});

describe("Task Cockpit shell helpers", () => {
  it.each([false, true])(
    "limits unassigned sessions regardless of cached Tech Spec: %s",
    (readable) => {
      expect(visibleCockpitTabs(everything(readable), false).map((tab) => tab.id)).toEqual([
        "session",
        "general",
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
      for (const panel of ["session", "general", "ai"]) {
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
      "Friction",
      "Smoke",
      "Git",
      "Debug",
      "Details",
      "Trace",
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
      expect(tabs[frictionIndex + 2].id).toBe("git");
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
    const rail = labels({ techSpec: false, friction, smoke, git: true });
    expect(rail.filter((label) => label === "Friction" || label === "Smoke")).toEqual(shown);
    expect(rail.filter((label) => label !== "Friction" && label !== "Smoke")).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Git",
      "Debug",
      "Details",
      "Trace",
    ]);
  });

  it("never adds Friction or Smoke to the unassigned set", () => {
    expect(labels(everything(true), false)).toEqual(["Session", "Indicators", "Debug"]);
  });

  it.each(["friction", "smoke-screenshots"])(
    "falls back to Session when the stored %s tab is hidden, and returns when it reappears",
    (stored) => {
      const hidden = { techSpec: true, friction: false, smoke: false, git: true };
      expect(resolveActiveCockpitTab(stored, hidden, true)).toBe("session");
      expect(resolveActiveCockpitTab(stored, everything(true), true)).toBe(stored);
    },
  );

  it("keeps a hidden Friction tab from affecting the other stored tabs", () => {
    const hidden = { techSpec: true, friction: false, smoke: false, git: true };
    for (const panel of ["plan", "checklist", "trace", "git", "ai", "details", "general"])
      expect(resolveActiveCockpitTab(panel, hidden, true)).toBe(panel);
  });

  describe("epic assistant sessions", () => {
    const epicTrace = {
      techSpec: false,
      friction: false,
      smoke: false,
      git: false,
      epicTrace: true,
    };
    it("adds only the Trace tab to the unassigned set", () => {
      expect(visibleCockpitTabs(epicTrace, false).map((tab) => tab.id)).toEqual([
        "session",
        "general",
        "ai",
        "trace",
      ]);
      expect(resolveActiveCockpitTab("trace", epicTrace, false)).toBe("trace");
      expect(resolveActiveCockpitTab("plan", epicTrace, false)).toBe("session");
    });

    it("keeps Trace hidden without an epic trace and for assigned tasks unchanged", () => {
      expect(visibleCockpitTabs({ ...epicTrace, epicTrace: false }, false)).toHaveLength(3);
      expect(visibleCockpitTabs(everything(true), true).map((tab) => tab.id)).toContain("trace");
    });

    it("derives availability from the epic trace flag", () => {
      const base = {
        activePanel: "trace",
        hasReadableTechSpec: false,
        friction: "empty",
        smoke: "empty",
        hasTaskFeatureBranch: false,
      } as const;
      expect(deriveCockpitTabAvailability({ ...base, hasEpicTrace: true }).epicTrace).toBe(true);
      expect(deriveCockpitTabAvailability(base).epicTrace).toBe(false);
    });
  });

  describe("deriveCockpitTabAvailability", () => {
    const derive = (
      activePanel: string | null,
      friction: CockpitContentState,
      smoke: CockpitContentState,
    ) =>
      deriveCockpitTabAvailability({
        activePanel,
        hasReadableTechSpec: true,
        friction,
        smoke,
        hasTaskFeatureBranch: true,
      });

    it("hides known-empty sources, even while their tab is stored as selected", () => {
      expect(derive("friction", "empty", "empty")).toEqual({
        techSpec: true,
        friction: false,
        smoke: false,
        git: true,
        epicTrace: false,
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

describe("Removed Diff tab", () => {
  it("has no Diff tab in any rail and resolves a stale stored diff panel to Session", () => {
    for (const assigned of [true, false])
      expect(visibleCockpitTabs(everything(true), assigned).map((tab) => tab.id)).not.toContain(
        "diff",
      );
    for (const assigned of [true, false])
      expect(resolveActiveCockpitTab("diff", everything(true), assigned)).toBe("session");
  });
});

describe("Git availability", () => {
  const rail = (git: boolean, assigned = true) =>
    visibleCockpitTabs({ techSpec: true, friction: true, smoke: true, git }, assigned).map(
      (tab) => tab.id,
    );

  it("omits Git without a recorded feature branch and keeps every other tab and order", () => {
    const withGit = rail(true);
    expect(withGit).toContain("git");
    expect(rail(false)).toEqual(withGit.filter((id) => id !== "git"));
  });

  it("keeps the unassigned set unchanged", () => {
    expect(rail(true, false)).toEqual(["session", "general", "ai"]);
    expect(rail(false, false)).toEqual(["session", "general", "ai"]);
  });

  it("falls back to Session for a stored Git selection and resolves it again when eligible", () => {
    const hidden = { techSpec: true, friction: true, smoke: true, git: false };
    expect(resolveActiveCockpitTab("git", hidden, true)).toBe("session");
    expect(resolveActiveCockpitTab("git", { ...hidden, git: true }, true)).toBe("git");
  });

  it("derives Git availability from the branch eligibility input only", () => {
    const derive = (hasTaskFeatureBranch: boolean, activePanel: string | null = "git") =>
      deriveCockpitTabAvailability({
        activePanel,
        hasReadableTechSpec: true,
        friction: "has-content",
        smoke: "has-content",
        hasTaskFeatureBranch,
      }).git;
    expect(derive(false)).toBe(false);
    expect(derive(true, "plan")).toBe(true);
  });
});

describe("taskHasRecordedFeatureBranch", () => {
  const repo = (featureBranch: string | null | undefined) =>
    ({
      name: "pivan",
      baseBranch: "main",
      featureBranch,
      deployTarget: null,
      pullRequests: [],
    }) as unknown as KanbanRepository;
  const meta = (...repositories: KanbanRepository[]) =>
    ({ repositories }) as unknown as KanbanMetadata;

  it.each([
    ["absent metadata", null],
    ["undefined metadata", undefined],
    ["no repositories", meta()],
    ["missing field", meta(repo(undefined))],
    ["null branch", meta(repo(null))],
    ["empty branch", meta(repo(""))],
    ["whitespace branch", meta(repo("  \t "))],
    ["all blank", meta(repo(""), repo(null), repo(" "))],
  ])("is false for %s", (_label, metadata) => {
    expect(taskHasRecordedFeatureBranch(metadata)).toBe(false);
  });

  it.each([
    ["a branch", meta(repo("e0005-t1-x"))],
    ["a mixed set", meta(repo(""), repo("feature/a"))],
    ["a padded branch", meta(repo(" feature/a "))],
  ])("is true for %s", (_label, metadata) => {
    expect(taskHasRecordedFeatureBranch(metadata)).toBe(true);
  });

  it("ignores base-only and PR-only metadata", () => {
    const prOnly = {
      ...repo(null),
      pullRequests: [{ number: 1, url: "u", state: "open", ci: null, taskLink: null }],
    } as unknown as KanbanRepository;
    expect(taskHasRecordedFeatureBranch(meta(prOnly))).toBe(false);
  });
});
