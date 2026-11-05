import type { OpenTab, AgentDiffTab, LiveCockpitTab } from "../../shared/editorTabs";

type GitDiffTab = Extract<OpenTab, { kind: "git-diff" }>;

/**
 * Project file tab factory. Editable workspace file from the project browser.
 */
export function makeProjectFileTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "project-file:/ws/readme.md",
    path: "/ws/readme.md",
    name: "readme.md",
    content: "# Hello",
    savedContent: "# Hello",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
    ...overrides,
  } as OpenTab;
}

/**
 * Task artifact tab factory. Read-only markdown from the task explorer.
 */
export function makeTaskArtifactTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "task-artifact:checklist",
    path: "/ws/epics/E0007/T0048/checklist.md",
    name: "checklist.md",
    content: "",
    savedContent: "",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "task-artifact",
    ...overrides,
  } as OpenTab;
}

/** Singleton live cockpit tab factory. */
export function makeLiveCockpitTab(overrides: Partial<LiveCockpitTab> = {}): LiveCockpitTab {
  return {
    id: "live-cockpit",
    path: "",
    name: "Live",
    content: "",
    savedContent: "",
    isDirty: false,
    language: "plaintext",
    isMarkdown: false,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "live-cockpit",
    ...overrides,
  };
}

/** Git diff tab factory — HEAD vs working-tree diff for a specific file. */
export function makeGitDiffTab(overrides: Partial<GitDiffTab> = {}): GitDiffTab {
  return {
    id: "git-diff:/src/file.ts",
    path: "/src/file.ts",
    name: "file.ts",
    content: "diff content",
    savedContent: "",
    isDirty: false,
    language: "diff",
    isMarkdown: false,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "git-diff",
    ...overrides,
  };
}

/** Agent diff tab factory — per-file agent diff from the cockpit turn timeline. */
export function makeAgentDiffTab(overrides: Partial<AgentDiffTab> = {}): AgentDiffTab {
  return {
    id: "agent-diff:turn-1/0/src/file.ts",
    path: "/src/file.ts",
    name: "file.ts",
    content: "",
    savedContent: "",
    isDirty: false,
    language: "diff",
    isMarkdown: false,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "agent-diff",
    agentDiffEdits: [],
    agentDiffSelectedIndex: 0,
    agentDiffWindowStart: 0,
    ...overrides,
  };
}
