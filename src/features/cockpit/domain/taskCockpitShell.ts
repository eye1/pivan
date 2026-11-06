const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "Indicators", icon: "📊" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "tech-spec", label: "Tech Spec", icon: "📐" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "trace", label: "Trace", icon: "🕘" },
  { id: "friction", label: "Friction", icon: "⚠️" },
  { id: "smoke-screenshots", label: "Smoke", icon: "📷" },
  { id: "diff", label: "Diff", icon: "🔺" },
  { id: "git", label: "Git", icon: "🌿" },
  { id: "ai", label: "Debug", icon: "🔍" },
  { id: "details", label: "Details", icon: "ℹ️" },
] as const;

export type CockpitTabId = (typeof COCKPIT_TABS)[number]["id"];

export function visibleCockpitTabs(hasReadableTechSpec: boolean, hasAssignedTask: boolean) {
  return COCKPIT_TABS.filter((tab) =>
    hasAssignedTask
      ? tab.id !== "tech-spec" || hasReadableTechSpec
      : tab.id === "session" || tab.id === "general" || tab.id === "diff" || tab.id === "ai",
  );
}

export function resolveActiveCockpitTab(
  activePanel: string | null | undefined,
  hasReadableTechSpec: boolean,
  hasAssignedTask: boolean,
): CockpitTabId {
  return (
    visibleCockpitTabs(hasReadableTechSpec, hasAssignedTask).find((tab) => tab.id === activePanel)
      ?.id ?? "session"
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
