import type { EditSource, EditHunk } from "../types/piRpcDiff";
export type { PiRpcDiffPayload, EditSource } from "../types/piRpcDiff";

export type EditRecord = {
  ts: number;
  before: string;
  after: string;
  diffRecordId?: DiffRecordId;
  notice?: string | null;
  source?: EditSource;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
};

type DiffRecordId = string;

export type DiffRecordSource =
  | "git-working-tree"
  | "pi-rpc-tool-result-diff"
  | "pi-rpc-write-finalizer"
  | "pi-rpc-input-preview";

export type DiffRecord = {
  id: DiffRecordId;
  source: DiffRecordSource;
  path: string;
  createdTs: number;
  before: string;
  after: string;
  sessionId?: number;
  rpcSessionId?: string;
  turnId?: string;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
  meta?: {
    isNewFile?: boolean;
    isDeleted?: boolean;
    notice?: string | null;
  };
};

export type CockpitTurnFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];
};

export type CockpitSessionFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];
  editCount: number;
  hasWrite: boolean;
  hasNewFile: boolean;
  hasDelete: boolean;
  hunkCount: number;
};

export type CockpitTurn = {
  turnId: string;
  cockpitSessionId: number;
  startedTs: number;
  endedTs: number | null;
  status: "in_progress" | "complete";
  promptPreview: string | null;
  files: Record<string, CockpitTurnFile>;
};

export type SessionActivity = {
  editingNowPath: string | null;
  currentTurnId: string | null;
  turns: CockpitTurn[];
};

export type CockpitDiffCategory = "worktree" | "scratch" | "taskHarness";
export type CockpitDiffFilters = Record<CockpitDiffCategory, boolean>;

export const DEFAULT_COCKPIT_DIFF_FILTERS: CockpitDiffFilters = {
  worktree: true,
  scratch: false,
  taskHarness: false,
};

export type CockpitDiffSelection = {
  path: string;
};
