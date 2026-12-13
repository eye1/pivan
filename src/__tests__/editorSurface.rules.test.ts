import { expect, it } from "vitest";
import { editorShortcut, projectEditorSurface } from "../app/editorSurface";
import { EDITOR_EMPTY_TAB_ID, type OpenTab } from "../shared/editorTabs";
import { makeProjectFileTab } from "./factories/tab";

const markdown = makeProjectFileTab({
  id: "file",
  path: "/ws/docs/brief.md",
  name: "brief.md",
  isMarkdown: true,
});

function project(overrides: Partial<Parameters<typeof projectEditorSurface>[0]> = {}) {
  return projectEditorSurface({
    kanbanVisible: false,
    workspaceRoot: "/ws",
    activeTab: markdown,
    activeTabId: markdown.id,
    markdownModes: {},
    markdownModesByPath: {},
    ...overrides,
  });
}

it.each([
  ["project-file", "editor"],
  ["task-artifact", "editor"],
  ["built-in", "editor"],
  ["log-preview", "editor"],
  ["live-cockpit", "cockpit"],
  ["git-diff", null],
] satisfies [OpenTab["kind"], string | null][])("selects the control for %s", (kind, surface) => {
  const activeTab: OpenTab =
    kind === "log-preview"
      ? {
          ...markdown,
          kind,
          workspace: "/ws",
          lifetime: "one",
          autoRefresh: true,
          refreshRequest: 0,
          refreshSettled: 0,
          snapshot: {
            state: "ready",
            path: markdown.path,
            text: "",
            size: 0,
            start: 0,
            version: "1",
            omittedPrefix: false,
            message: null,
          },
        }
      : { ...markdown, kind };
  expect(project({ activeTab }).mainSurface).toBe(surface);
  expect(project({ activeTab, kanbanVisible: true }).mainSurface).toBe("kanban");
});

it("distinguishes empty Editor from no selection and derives matching titles", () => {
  expect(project({ activeTab: null, activeTabId: EDITOR_EMPTY_TAB_ID })).toMatchObject({
    editorEmpty: true,
    mainSurface: "editor",
    breadcrumb: { filename: "Editor", trail: "" },
    markdownMode: "preview",
    markdownChoices: [],
    showRefreshButton: false,
  });
  expect(project({ activeTab: null, activeTabId: null })).toMatchObject({
    editorEmpty: false,
    mainSurface: null,
    breadcrumb: { filename: "No surface selected", trail: "" },
  });
});

it.each([
  ["relative document", markdown, false, "brief.md", "docs"],
  [
    "external document",
    { ...markdown, path: "/external/brief.md" },
    false,
    "brief.md",
    "/external",
  ],
  ["single component", { ...markdown, path: "brief.md" }, false, "brief.md", ""],
  ["built-in", { ...markdown, kind: "built-in" }, false, "brief.md", ""],
  ["cockpit", { ...markdown, kind: "live-cockpit" }, false, "Cockpit", ""],
  ["kanban", markdown, true, "Kanban board", ""],
] satisfies [string, OpenTab, boolean, string, string][])(
  "derives the %s breadcrumb",
  (_label, activeTab, kanbanVisible, filename, trail) => {
    expect(project({ activeTab, kanbanVisible }).breadcrumb).toEqual({ filename, trail });
  },
);

it("prefers tab id over the path fallback and otherwise defaults to preview", () => {
  expect(project().markdownMode).toBe("preview");
  expect(project({ markdownModesByPath: { [markdown.path]: "source" } }).markdownMode).toBe(
    "source",
  );
  expect(
    project({
      markdownModes: { file: "source" },
      markdownModesByPath: { [markdown.path]: "preview" },
    }).markdownMode,
  ).toBe("source");
});

it.each([
  ["editable markdown", {}, false, ["source", "preview"], true],
  ["read-only markdown", { isReadOnly: true }, false, ["preview"], true],
  ["built-in", { kind: "built-in", isReadOnly: true }, false, ["source", "preview"], false],
  ["cockpit", { kind: "live-cockpit" }, false, [], false],
  ["git diff", { kind: "git-diff", isMarkdown: false }, false, [], false],
  ["image", { isMarkdown: false, isImage: true }, false, [], true],
  ["plain file", { isMarkdown: false }, false, [], false],
  ["log preview", { kind: "log-preview", isMarkdown: false }, false, [], false],
  ["behind kanban", {}, true, [], false],
] satisfies [string, Partial<OpenTab>, boolean, string[], boolean][])(
  "projects markdown and refresh controls for %s",
  (_label, tab, kanbanVisible, markdownChoices, showRefreshButton) => {
    expect(
      project({
        activeTab: makeProjectFileTab({ ...markdown, ...tab }),
        kanbanVisible,
        markdownModes: { file: "source" },
      }),
    ).toMatchObject({ markdownChoices, showRefreshButton });
  },
);

it("keys cleanup to the active diff path, independently of the Kanban overlay", () => {
  const activeTab = { ...markdown, kind: "git-diff" as const };
  expect(project().activeGitDiffPath).toBeNull();
  expect(project({ activeTab }).activeGitDiffPath).toBe(activeTab.path);
  expect(project({ activeTab, kanbanVisible: true }).activeGitDiffPath).toBe(activeTab.path);
});

it.each([
  ["5", "cockpit"],
  ["6", "kanban"],
  ["7", "editor"],
])("maps only command-%s to %s", (key, action) => {
  const command = { key, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
  expect(editorShortcut(command)).toBe(action);
  for (const modifiers of [
    { metaKey: false },
    { ctrlKey: true },
    { altKey: true },
    { shiftKey: true },
  ]) {
    expect(editorShortcut({ ...command, ...modifiers })).toBeNull();
  }
});

it("routes shift-command-N but not plain N or deprecated Create task", () => {
  const event = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: true };
  for (const key of ["n", "N"]) expect(editorShortcut({ ...event, key })).toBe("newSession");
  for (const key of ["t", "T", "8"]) expect(editorShortcut({ ...event, key })).toBeNull();
  for (const modifiers of [
    { metaKey: false },
    { ctrlKey: true },
    { altKey: true },
    { shiftKey: false },
  ]) {
    expect(editorShortcut({ ...event, key: "n", ...modifiers })).toBeNull();
  }
});
