import type { EditRecord } from "./cockpitFacts";

export type MarkdownMode = "source" | "preview";
export const LIVE_COCKPIT_TAB_ID = "task-cockpit:live";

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

/** User-opened transient read-only log identity; text never enters writable document state. */
export type LiveLogTab = BaseTab & { kind: "live-log"; workspaceRoot: string };

export type OpenTab =
  | ProjectFileTab
  | TaskArtifactTab
  | LiveCockpitTab
  | GitDiffTab
  | AgentDiffTab
  | LiveLogTab;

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

export type TabEditorViewState = {
  position: TabEditorPosition | null;
  selection: TabEditorSelection | null;
  scrollTop: number;
  scrollLeft: number;
  markdownPreviewScrollTop: number;
  markdownPreviewScrollLeft: number;
  monacoViewState: unknown | null;
};
