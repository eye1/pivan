import type {
  CockpitDiffCategory,
  CockpitDiffFilters,
  CockpitSessionFile,
  CockpitTurn,
  CockpitTurnFile,
  EditRecord,
} from "../../../shared/cockpitFacts";

export { DIFF_EDIT_WINDOW_SIZE, canShowAllEdits } from "../../../shared/editWindow";

export type CockpitDiffRoots = {
  workspaceRoot: string | null;
  worktreeRoot: string | null;
};

// Classification is lexical ownership, never permission to read or follow a symlink.
// Reject unresolved/traversing paths instead of guessing which root they belong to.
function normalizeReviewPath(path: string): string | null {
  const normalized = path.replace(/\\/g, "/");
  if (!normalized.startsWith("/") || normalized.includes("\0")) return null;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  return `/${segments.join("/")}`;
}

function relativeSegments(path: string, root: string | null): string[] {
  if (!root) return [];
  const normalizedRoot = normalizeReviewPath(root);
  if (!normalizedRoot || normalizedRoot === "/" || !path.startsWith(`${normalizedRoot}/`))
    return [];
  return path.slice(normalizedRoot.length + 1).split("/");
}

function isTaskSourceAlias(segments: string[]): boolean {
  return (
    (segments[0] === "source-worktree" && segments.length >= 2) ||
    (segments[0] === "source-worktrees" && segments.length >= 3)
  );
}

function classifyCockpitDiffPath(
  path: string,
  roots: CockpitDiffRoots,
): CockpitDiffCategory | null {
  const normalized = normalizeReviewPath(path);
  if (!normalized) return null;
  // App-owned physical layout: <worktree-root>/<repo>/<task-branch>/<file>.
  if (relativeSegments(normalized, roots.worktreeRoot).length >= 3) return "worktree";

  const workspace = relativeSegments(normalized, roots.workspaceRoot);
  // Preserve recorded legacy physical worktrees, but never primary repos.
  if (workspace[0] === "repos" && workspace[1] === "_worktrees" && workspace.length >= 5)
    return "worktree";

  const scratch =
    workspace[0] === "tmp" && /^E\d+$/.test(workspace[1] ?? "") && /^T\d+$/.test(workspace[2] ?? "")
      ? workspace.slice(3)
      : [];
  // Historical task-local scratch source aliases remain readable after expiry.
  const legacyScratch =
    workspace[0] === "epics" &&
    /^E\d+-[^/]+$/.test(workspace[1] ?? "") &&
    /^T\d+(?:-[^/]+)?$/.test(workspace[2] ?? "") &&
    workspace[3] === "tmp"
      ? workspace.slice(4)
      : [];
  if (isTaskSourceAlias(scratch) || isTaskSourceAlias(legacyScratch)) return "worktree";
  if (
    [scratch[0], legacyScratch[0]].some(
      (role) => role === "source-worktree" || role === "source-worktrees",
    )
  )
    return null;
  if (scratch.length > 0) return "scratch";
  if (workspace[0] === "epics" && workspace.length >= 2) return "taskHarness";
  return null;
}

export function filterCockpitDiffFiles(
  files: CockpitSessionFile[],
  roots: CockpitDiffRoots,
  filters: CockpitDiffFilters,
): CockpitSessionFile[] {
  return files.filter((file) => {
    const category = classifyCockpitDiffPath(file.path, roots);
    return category !== null && filters[category];
  });
}

function getAllTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files).sort((left, right) => right.lastEditTs - left.lastEditTs);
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

export function getSessionFiles(turns: CockpitTurn[]): CockpitSessionFile[] {
  const editsByPath = new Map<string, EditRecord[]>();

  for (const turn of [...turns].reverse()) {
    for (const file of getAllTurnFiles(turn)) {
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
