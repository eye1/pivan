import {
  canChooseMarkdownSource,
  resolveTabMarkdownMode,
  showsContentRefresh,
} from "../features/editor/domain/tabView";
import { EDITOR_EMPTY_TAB_ID, type MarkdownMode, type OpenTab } from "../shared/editorTabs";

const MARKDOWN_MODES: readonly MarkdownMode[] = ["source", "preview"];
const PREVIEW_ONLY: readonly MarkdownMode[] = ["preview"];
const NO_MARKDOWN_MODES: readonly MarkdownMode[] = [];

function selectedSurface(kanbanVisible: boolean, tab: OpenTab | null, editorEmpty: boolean) {
  if (kanbanVisible) return "kanban";
  if (tab?.kind === "live-cockpit") return "cockpit";
  if (
    editorEmpty ||
    tab?.kind === "project-file" ||
    tab?.kind === "task-artifact" ||
    tab?.kind === "built-in" ||
    tab?.kind === "log-preview"
  )
    return "editor";
  return null;
}

function editorBreadcrumb(
  kanbanVisible: boolean,
  tab: OpenTab | null,
  root: string,
  empty: boolean,
) {
  if (kanbanVisible) return { filename: "Kanban board", trail: "" };
  if (!tab) return { filename: empty ? "Editor" : "No surface selected", trail: "" };
  if (tab.kind === "live-cockpit") return { filename: "Cockpit", trail: "" };
  if (tab.kind === "built-in") return { filename: tab.name, trail: "" };
  const relativePath =
    root && tab.path.startsWith(root) ? tab.path.slice(root.length).replace(/^\//, "") : tab.path;
  return { filename: tab.name, trail: relativePath.split("/").slice(0, -1).join("/") };
}

export function projectEditorSurface({
  kanbanVisible,
  activeTab,
  activeTabId,
  workspaceRoot,
  markdownModes,
  markdownModesByPath,
}: {
  kanbanVisible: boolean;
  activeTab: OpenTab | null;
  activeTabId: string | null;
  workspaceRoot: string;
  markdownModes: Record<string, MarkdownMode>;
  markdownModesByPath: Record<string, MarkdownMode>;
}) {
  const editorEmpty = activeTabId === EDITOR_EMPTY_TAB_ID;
  const documentVisible = !kanbanVisible && activeTab !== null && activeTab.kind !== "live-cockpit";
  const sourceAllowed = documentVisible && canChooseMarkdownSource(activeTab);
  return {
    editorEmpty,
    mainSurface: selectedSurface(kanbanVisible, activeTab, editorEmpty),
    breadcrumb: editorBreadcrumb(kanbanVisible, activeTab, workspaceRoot, editorEmpty),
    activeGitDiffPath: activeTab?.kind === "git-diff" ? activeTab.path : null,
    markdownMode: sourceAllowed
      ? resolveTabMarkdownMode(activeTab, markdownModes, markdownModesByPath)
      : ("preview" as const),
    markdownChoices:
      documentVisible && activeTab.isMarkdown
        ? sourceAllowed
          ? MARKDOWN_MODES
          : PREVIEW_ONLY
        : NO_MARKDOWN_MODES,
    showRefreshButton: !kanbanVisible && showsContentRefresh(activeTab),
  };
}

export function editorShortcut({
  key,
  metaKey,
  ctrlKey,
  altKey,
  shiftKey,
}: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">) {
  if (!metaKey || ctrlKey || altKey) return null;
  if (shiftKey) return key.toLowerCase() === "n" ? "newSession" : null;
  switch (key) {
    case "5":
      return "cockpit";
    case "6":
      return "kanban";
    case "7":
      return "editor";
    default:
      return null;
  }
}
