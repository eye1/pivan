const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "Indicators", icon: "📊" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "tech-spec", label: "Tech Spec", icon: "📐" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "friction", label: "Friction", icon: "⚠️" },
  { id: "smoke-screenshots", label: "Smoke", icon: "📷" },
  { id: "diff", label: "Diff", icon: "🔺" },
  { id: "git", label: "Git", icon: "🌿" },
  { id: "ai", label: "Debug", icon: "🔍" },
  { id: "details", label: "Details", icon: "ℹ️" },
  { id: "trace", label: "Trace", icon: "🕘" },
] as const;

export type CockpitTabId = (typeof COCKPIT_TABS)[number]["id"];

/** What a content-driven tab source currently knows. "unknown" is not "empty". */
export type CockpitContentState = "has-content" | "empty" | "unknown";

export interface CockpitTabAvailability {
  techSpec: boolean;
  friction: boolean;
  smoke: boolean;
  /** Git is offered only once the task records a repository feature branch. */
  git: boolean;
}

/**
 * One availability input for the rail and the active-tab fallback. Friction and Smoke are
 * hidden only once their source is known to be empty; while a source is unknown (loading,
 * hidden document, listing error) its tab stays available only if it is the selected one,
 * so a viewing operator is never ejected and a loading rail never flickers the tab in.
 */
export function deriveCockpitTabAvailability(input: {
  activePanel: string | null | undefined;
  hasReadableTechSpec: boolean;
  friction: CockpitContentState;
  smoke: CockpitContentState;
  hasTaskFeatureBranch: boolean;
}): CockpitTabAvailability {
  const available = (state: CockpitContentState, tabId: CockpitTabId) =>
    state === "has-content" || (state === "unknown" && input.activePanel === tabId);
  return {
    techSpec: input.hasReadableTechSpec,
    friction: available(input.friction, "friction"),
    smoke: available(input.smoke, "smoke-screenshots"),
    git: input.hasTaskFeatureBranch,
  };
}

export function visibleCockpitTabs(availability: CockpitTabAvailability, hasAssignedTask: boolean) {
  return COCKPIT_TABS.filter((tab) => {
    if (!hasAssignedTask)
      return tab.id === "session" || tab.id === "general" || tab.id === "diff" || tab.id === "ai";
    if (tab.id === "tech-spec") return availability.techSpec;
    if (tab.id === "friction") return availability.friction;
    if (tab.id === "smoke-screenshots") return availability.smoke;
    if (tab.id === "git") return availability.git;
    return true;
  });
}

export function resolveActiveCockpitTab(
  activePanel: string | null | undefined,
  availability: CockpitTabAvailability,
  hasAssignedTask: boolean,
): CockpitTabId {
  return (
    visibleCockpitTabs(availability, hasAssignedTask).find((tab) => tab.id === activePanel)?.id ??
    "session"
  );
}

export function makeTaskArtifactTab(
  idPrefix: string,
  path: string | null,
  content: string | null,
  fallbackName: string,
) {
  if (!path) return null;
  return {
    id: `${idPrefix}:${path}`,
    path,
    name: path.split("/").pop() ?? fallbackName,
    content: content ?? "",
    savedContent: content ?? "",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "task-artifact" as const,
  };
}
