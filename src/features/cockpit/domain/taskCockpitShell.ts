const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "General", icon: "🧭" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "tech-spec", label: "Tech Spec", icon: "📐" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "trace", label: "Trace", icon: "🕘" },
  { id: "friction", label: "Friction", icon: "⚠️" },
  { id: "smoke-screenshots", label: "Smoke Screenshots", icon: "📷" },
  { id: "diff", label: "Diff", icon: "🔺" },
  { id: "git", label: "Git", icon: "🌿" },
  { id: "ai", label: "AI Trace", icon: "💬" },
  { id: "details", label: "Details", icon: "ℹ️" },
] as const;

export type CockpitTabId = (typeof COCKPIT_TABS)[number]["id"];

function isCockpitTabId(value: string): value is CockpitTabId {
  return COCKPIT_TABS.some((tab) => tab.id === value);
}

export function visibleCockpitTabs(hasReadableTechSpec: boolean) {
  return COCKPIT_TABS.filter((tab) => tab.id !== "tech-spec" || hasReadableTechSpec);
}

export function resolveActiveCockpitTab(
  activePanel: string | null | undefined,
  hasReadableTechSpec: boolean,
): CockpitTabId {
  const panel = activePanel ?? "";
  return isCockpitTabId(panel) && (panel !== "tech-spec" || hasReadableTechSpec)
    ? panel
    : "session";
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
