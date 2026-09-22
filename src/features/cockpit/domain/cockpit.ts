import type {
  CockpitSessionFile,
  CockpitTurn,
  CockpitTurnFile,
  EditRecord,
} from "../../../shared/cockpitFacts";

// ── agentDiffWindow — shared diff-edit-window pagination helpers ──

/** Number of edit tabs visible at one time in the edit-window strip. */
export const DIFF_EDIT_WINDOW_SIZE = 5;

export function computeEditWindow<T>(
  edits: T[],
  windowStart: number,
): { visibleEdits: T[]; windowEnd: number; olderCount: number; newerCount: number } {
  const windowEnd = Math.min(windowStart + DIFF_EDIT_WINDOW_SIZE, edits.length);
  return {
    visibleEdits: edits.slice(windowStart, windowEnd),
    windowEnd,
    olderCount: windowStart,
    newerCount: edits.length - windowEnd,
  };
}

export function initialWindowStart(editCount: number): number {
  return Math.max(0, editCount - DIFF_EDIT_WINDOW_SIZE);
}

// ── cockpitTurnHelpers — harness-path filtering and turn file helpers ──

type SourceReviewRoots = {
  repositoriesRoot?: string | null;
  worktreeRoot?: string | null;
};

type SessionFilesOptions = {
  includeHarnessReviewPaths?: boolean;
  sourceRoots?: SourceReviewRoots;
};

function normalizeReviewPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

function pathSegments(path: string): string[] {
  return normalizeReviewPath(path).split("/").filter(Boolean);
}

function isPathInsideRoot(path: string, root: string | null | undefined): boolean {
  if (!root) return false;
  const normalizedPath = normalizeReviewPath(path);
  const normalizedRoot = normalizeReviewPath(root);
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`);
}

function relativeSegments(path: string, root: string | null | undefined): string[] {
  if (!root || !isPathInsideRoot(path, root)) return [];
  const normalizedPath = normalizeReviewPath(path);
  const normalizedRoot = normalizeReviewPath(root);
  if (normalizedPath === normalizedRoot) return [];
  return normalizedPath
    .slice(normalizedRoot.length + 1)
    .split("/")
    .filter(Boolean);
}

function hasConcreteChildInsideRoot(
  path: string,
  root: string | null | undefined,
  minimumSegments: number,
): boolean {
  return relativeSegments(path, root).length >= minimumSegments;
}

function siblingWorktreeRoot(repositoriesRoot: string | null | undefined): string | null {
  if (!repositoriesRoot) return null;
  const normalized = normalizeReviewPath(repositoriesRoot);
  if (!normalized.endsWith("/repositories")) return null;
  return `${normalized.slice(0, -"/repositories".length)}/worktrees`;
}

function isReposTreePath(path: string): boolean {
  const segments = pathSegments(path);
  const reposIndex = segments.indexOf("repos");
  return reposIndex >= 0 && reposIndex < segments.length - 1;
}

function isTaskSourceAliasPath(path: string): boolean {
  const segments = pathSegments(path);
  const sourceWorktreeIndex = segments.indexOf("source-worktree");
  if (sourceWorktreeIndex >= 0 && sourceWorktreeIndex < segments.length - 1) return true;

  const sourceWorktreesIndex = segments.indexOf("source-worktrees");
  return sourceWorktreesIndex >= 0 && sourceWorktreesIndex < segments.length - 2;
}

function isSourceReviewPath(path: string, sourceRoots: SourceReviewRoots = {}): boolean {
  if (isReposTreePath(path) || isTaskSourceAliasPath(path)) return true;
  if (hasConcreteChildInsideRoot(path, sourceRoots.repositoriesRoot, 2)) return true;
  if (hasConcreteChildInsideRoot(path, sourceRoots.worktreeRoot, 3)) return true;
  return hasConcreteChildInsideRoot(path, siblingWorktreeRoot(sourceRoots.repositoriesRoot), 3);
}

function isHarnessReviewPath(path: string, sourceRoots?: SourceReviewRoots): boolean {
  if (isSourceReviewPath(path, sourceRoots)) return false;

  const normalizedPath = normalizeReviewPath(path);
  return (
    /\/epics\//.test(normalizedPath) ||
    /\/audits\//.test(normalizedPath) ||
    /\/reports\//.test(normalizedPath) ||
    /\/(AGENTS|CLAUDE|README|SETUP|MEMORY|repos)\.md$/.test(normalizedPath) ||
    /\/(INDEX|epic|checklist|plan|trace)\.md$/.test(normalizedPath)
  );
}

function getAllTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files).sort((left, right) => right.lastEditTs - left.lastEditTs);
}

function getTurnFiles(turn: CockpitTurn, options: SessionFilesOptions = {}): CockpitTurnFile[] {
  const files = getAllTurnFiles(turn);
  if (options.includeHarnessReviewPaths) return files;
  return files.filter((file) => !isHarnessReviewPath(file.path, options.sourceRoots));
}

function isNewFileEdit(edit: EditRecord): boolean {
  return edit.before.length === 0 && edit.after.length > 0;
}

function isDeleteEdit(edit: EditRecord): boolean {
  return edit.before.length > 0 && edit.after.length === 0;
}

function isWriteEdit(edit: EditRecord): boolean {
  return edit.toolName === "write";
}

function summarizeSessionFile(path: string, edits: EditRecord[]): CockpitSessionFile {
  const firstEditTs = edits[0]?.ts ?? 0;
  const lastEditTs = edits[edits.length - 1]?.ts ?? firstEditTs;
  return {
    path,
    firstEditTs,
    lastEditTs,
    edits,
    editCount: edits.length,
    hasWrite: edits.some(isWriteEdit),
    hasNewFile: edits.some(isNewFileEdit),
    hasDelete: edits.some(isDeleteEdit),
    hunkCount: edits.reduce((total, edit) => total + (edit.hunks?.length ?? 0), 0),
  };
}

export function getSessionFiles(
  turns: CockpitTurn[],
  options: SessionFilesOptions = {},
): CockpitSessionFile[] {
  const editsByPath = new Map<string, EditRecord[]>();

  for (const turn of [...turns].reverse()) {
    for (const file of getTurnFiles(turn, options)) {
      const existing = editsByPath.get(file.path) ?? [];
      editsByPath.set(file.path, [...existing, ...file.edits]);
    }
  }

  return Array.from(editsByPath.entries())
    .map(([path, edits]) => summarizeSessionFile(path, edits))
    .filter((file) => file.editCount > 0)
    .sort(
      (left, right) => right.lastEditTs - left.lastEditTs || left.path.localeCompare(right.path),
    );
}

export function countSessionFileEdits(files: CockpitSessionFile[]): number {
  return files.reduce((total, file) => total + file.editCount, 0);
}

export function canShowAllEdits(edits: EditRecord[]): boolean {
  if (edits.length <= 1) return false;
  if (edits.some((edit) => edit.source === "pi-rpc-tool-result-diff")) return false;
  for (let index = 1; index < edits.length; index += 1) {
    if ((edits[index - 1]?.after ?? "") !== (edits[index]?.before ?? "")) return false;
  }
  return true;
}
