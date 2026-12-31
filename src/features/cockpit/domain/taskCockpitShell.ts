const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "Indicators", icon: "📊" },
  { id: "brief", label: "Brief", icon: "📄" },
  { id: "decisions", label: "Decisions", icon: "⚖️" },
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
  general: "Session cost, timing, tool calls, and files read.",
  brief: "The brief linked to this session.",
  decisions: "Decisions made in this epic outside tasks, and your corrections.",
  plan: "Task’s implementation plan.",
  "tech-spec": "Task’s technical specification.",
  checklist: "Task’s progress.",
  review: "Saved reviewer verdicts.",
  git: "Repository changes.",
  ai: "AI messages and tool activity for easier inspection.",
  details: "Task’s operational details.",
  trace: "Task’s work history. In most cases not intended for operator.",
};

export function cockpitTabTooltip(tab: CockpitTabId) {
  return COCKPIT_TAB_TOOLTIPS[tab];
}

function compactGitCount(value: number | string | null): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== "string") return null;
  const match = /^([1-9][0-9]*)(\+| · Last-known(?: \/ incomplete)?)?$/.exec(value);
  if (!match || match[0] !== value) return null;
  return `${match[1]}${match[2] === "+" || match[2]?.endsWith(" / incomplete") ? "+" : ""}`;
}

export function cockpitTabBadge(
  tab: CockpitTabId,
  facts: {
    gitBadgeCount: number | string | null;
    frictionBadge: { label: string; description: string } | null;
    smokeBadgeCount: number;
    checklistProgress: { total: number; checked: number } | null;
    briefQuestions?: number;
  },
): { badge: string | null; label?: string; waiting?: string } {
  const { frictionBadge, smokeBadgeCount, checklistProgress, briefQuestions } = facts;
  if (tab === "git") {
    const badge = compactGitCount(facts.gitBadgeCount);
    return { badge, label: `Git${badge ? ` ${badge}` : ""}` };
  }
  if (tab === "friction" && frictionBadge) {
    return { badge: frictionBadge.label, label: `Friction, ${frictionBadge.description}` };
  }
  if (tab === "brief" && briefQuestions) {
    const waiting = `${briefQuestions} question${briefQuestions === 1 ? "" : "s"} for you`;
    return { badge: String(briefQuestions), label: `Brief, ${waiting}`, waiting };
  }
  if (tab === "smoke-screenshots" && smokeBadgeCount > 0) {
    return { badge: String(smokeBadgeCount) };
  }
  if (tab === "checklist" && checklistProgress && checklistProgress.total > 0) {
    return { badge: `${checklistProgress.checked}/${checklistProgress.total}` };
  }
  return { badge: null };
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
  decisions?: boolean;
  epicBrief?: boolean;
}

export function deriveCockpitTabAvailability(input: {
  activePanel: string | null | undefined;
  hasReadableTechSpec: boolean;
  hasReview?: boolean;
  friction: CockpitContentState;
  smoke: CockpitContentState;
  hasTaskFeatureBranch: boolean;
  hasDecisionLog?: boolean;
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
    decisions: input.hasDecisionLog ?? false,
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
        (tab.id === "decisions" && availability.decisions === true)
      );
    }
    if (tab.id === "brief" || tab.id === "decisions") return false;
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
