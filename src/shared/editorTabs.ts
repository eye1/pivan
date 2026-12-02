import type { LogTailSnapshot, LogPreviewView } from "./logTail";

export type MarkdownMode = "source" | "preview";
export const LIVE_COCKPIT_TAB_ID = "task-cockpit:live";
export const EDITOR_EMPTY_TAB_ID = "editor:empty";

type BaseTab = {
  sourceCheckout?: string;
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  isDirty: boolean;
  language: string;
  isMarkdown: boolean;
  isImage: boolean;
  imageUrl: string | null;
  isReadOnly: boolean;
};

type ProjectFileTab = BaseTab & { kind: "project-file" };

type TaskArtifactTab = BaseTab & { kind: "task-artifact" };

type BuiltInTab = BaseTab & { kind: "built-in" };

export type LiveCockpitTab = BaseTab & {
  kind: "live-cockpit";
};

type GitDiffTab = BaseTab & { kind: "git-diff" };

export type LogPreviewTab = BaseTab & {
  kind: "log-preview";
  workspace: string;
  lifetime: string;
  autoRefresh: boolean;
  refreshRequest: number;
  refreshSettled: number;
  snapshot: LogTailSnapshot;
  view?: LogPreviewView;
};

export type OpenTab =
  ProjectFileTab | TaskArtifactTab | BuiltInTab | LiveCockpitTab | GitDiffTab | LogPreviewTab;

type TabEditorPosition = {
  lineNumber: number;
  column: number;
};

type TabEditorSelection = {
  selectionStartLineNumber: number;
  selectionStartColumn: number;
  positionLineNumber: number;
  positionColumn: number;
};

export interface RecentFilePosition {
  scrollTop: number;
  cursorLine: number;
  cursorColumn: number;
}

export type TabEditorViewState = {
  position: TabEditorPosition | null;
  selection: TabEditorSelection | null;
  scrollTop: number;
  scrollLeft: number;
  markdownPreviewScrollTop: number;
  markdownPreviewScrollLeft: number;
  monacoViewState: unknown | null;
};
