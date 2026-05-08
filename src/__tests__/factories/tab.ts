import type { OpenTab } from "../../types";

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
    path: "/ws/epics/E0007/T048/checklist.md",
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
