import type { EditRecord } from "./cockpitFacts";
import type { LogTailSnapshot, LogPreviewView } from "./logTail";

export type MarkdownMode = "source" | "preview";
export const LIVE_COCKPIT_TAB_ID = "task-cockpit:live";
/** Explicit Editor intent with no eligible open document; not a physical tab. */
export const EDITOR_EMPTY_TAB_ID = "editor:empty";

// OpenTab — discriminated union
//
// Each tab variant has a `kind` field that is the reliable discriminant for
// render branches.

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

/** Normal workspace file opened from the project browser. Editable. */
type ProjectFileTab = BaseTab & { kind: "project-file" };

/** Task artifact file (checklist, plan, trace) opened from the task explorer. Read-only. */
type TaskArtifactTab = BaseTab & { kind: "task-artifact" };

/** Immutable compiled asset; path is a logical identity, never a disk path. */
type BuiltInTab = BaseTab & { kind: "built-in" };

/** Singleton live cockpit tab. Marker shape only — content is in sessionsSlice (T057). */
export type LiveCockpitTab = BaseTab & {
  kind: "live-cockpit";
};

/** Git HEAD vs working-tree diff tab for a specific file. */
type GitDiffTab = BaseTab & { kind: "git-diff" };

/** Per-file agent diff tab opened from the cockpit turn timeline. */
export type AgentDiffTab = BaseTab & {
  kind: "agent-diff";
  agentDiffEdits: EditRecord[];
  agentDiffSelectedIndex: number | "total";
  agentDiffWindowStart: number;
};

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
  | ProjectFileTab
  | TaskArtifactTab
  | BuiltInTab
  | LiveCockpitTab
  | GitDiffTab
  | AgentDiffTab
  | LogPreviewTab;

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

/** Bounded recent-file metadata, never a Monaco snapshot or draft. */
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
