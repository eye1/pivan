export const recoveryTabs = {
  sidebarView: ["project", "tasks", "diff", "pi-sessions"],
  filesSubtab: ["workspace", "sources", "built-ins"],
  cockpitPanel: [
    "session",
    "general",
    "brief",
    "decisions",
    "checklist",
    "review",
    "trace",
    "friction",
    "smoke-screenshots",
    "plan",
    "tech-spec",
    "git",
    "ai",
    "details",
  ],
} as const;

export type SidebarView = (typeof recoveryTabs.sidebarView)[number];
export type FilesSubtab = (typeof recoveryTabs.filesSubtab)[number];
export type CockpitRailPanel = (typeof recoveryTabs.cockpitPanel)[number];
