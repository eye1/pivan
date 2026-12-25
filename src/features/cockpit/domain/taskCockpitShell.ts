const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "Indicators", icon: "📊" },
  { id: "brief", label: "Brief", icon: "📄" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "tech-spec", label: "Tech Spec", icon: "📐" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "review", label: "Review", icon: "🗒️" },
  { id: "friction", label: "Friction", icon: "⚠️" },
  { id: "smoke-screenshots", label: "Smoke", icon: "📷" },
  { id: "git", label: "Git", icon: "🌿" },
  { id: "ai", label: "Debug", icon: "🔍" },
  { id: "details", label: "Details", icon: "ℹ️" },
  { id: "trace", label: "Trace", icon: "🕘" },
] as const;

export type CockpitTabId = (typeof COCKPIT_TABS)[number]["id"];

const COCKPIT_TAB_TOOLTIPS: Partial<Record<CockpitTabId, string>> = {
  session: "AI conversation feed.",
  general:
    "Cost and performance insights. Use it to find inefficiencies and optimise agentic workflow.",
  brief: "Feature briefs this session has worked with.",
  plan: "Task’s implementation plan.",
  "tech-spec": "Task’s technical specification.",
  checklist: "Task’s progress.",
  review: "Saved reviewer verdicts.",
  git: "Repository changes.",
  ai: "AI messages and tool activity for easier inspection.",
  details: "Task’s operational details.",
  trace: "Task’s work history. In most cases not intended for operator.",
};

export function cockpitTabTooltip(tab: CockpitTabId, hasAssignedTask: boolean) {
  return tab === "trace" && !hasAssignedTask
    ? "Epic’s operational log: decisions and work that no task or brief records."
    : COCKPIT_TAB_TOOLTIPS[tab];
}

export type CockpitContentState = "has-content" | "empty" | "unknown";

export function smokeContentState(known: boolean, count: number): CockpitContentState {
  if (!known) return "unknown";
  return count > 0 ? "has-content" : "empty";
}

export interface CockpitTabAvailability {
  techSpec: boolean;
  review?: boolean;
  friction: boolean;
  smoke: boolean;
  git: boolean;
  epicTrace?: boolean;
  epicBrief?: boolean;
}

export function deriveCockpitTabAvailability(input: {
  activePanel: string | null | undefined;
  hasReadableTechSpec: boolean;
  hasReview?: boolean;
  friction: CockpitContentState;
  smoke: CockpitContentState;
  hasTaskFeatureBranch: boolean;
  hasEpicTrace?: boolean;
  hasEpicBrief?: boolean;
}): CockpitTabAvailability {
  const available = (state: CockpitContentState, tabId: CockpitTabId) =>
    state === "has-content" || (state === "unknown" && input.activePanel === tabId);
  return {
    techSpec: input.hasReadableTechSpec,
    ...(input.hasReview ? { review: true } : {}),
    friction: available(input.friction, "friction"),
    smoke: available(input.smoke, "smoke-screenshots"),
    git: input.hasTaskFeatureBranch,
    epicTrace: input.hasEpicTrace ?? false,
    ...(input.hasEpicBrief ? { epicBrief: true } : {}),
  };
}

export function visibleCockpitTabs(availability: CockpitTabAvailability, hasAssignedTask: boolean) {
  return COCKPIT_TABS.filter((tab) => {
    if (!hasAssignedTask) {
      return (
        tab.id === "session" ||
        tab.id === "general" ||
        tab.id === "ai" ||
        (tab.id === "brief" && availability.epicBrief === true) ||
        (tab.id === "trace" && availability.epicTrace === true)
      );
    }
    if (tab.id === "brief") return false;
    if (tab.id === "tech-spec") return availability.techSpec;
    if (tab.id === "review") return availability.review === true;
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
