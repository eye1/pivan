import type { ReviewComment } from "./types";

// ---------------------------------------------------------------------------
// Pure reducer for review comments — T031
//
// Comments are in-memory only (restart wipes them). They are scoped to a
// single turn and live alongside the harness-driven SessionActivity in a
// per-session Record.
// ---------------------------------------------------------------------------

let nextIdCounter = 1;
function nextId(): string {
  return `rc-${Date.now()}-${nextIdCounter++}`;
}

export function addComment(
  state: ReviewComment[],
  params: {
    turnId: string;
    filePath: string | null;
    lineStart: number | null;
    lineEnd: number | null;
    body: string;
  },
): ReviewComment[] {
  const now = Date.now();
  const comment: ReviewComment = {
    id: nextId(),
    turnId: params.turnId,
    filePath: params.filePath,
    lineStart: params.lineStart,
    lineEnd: params.lineEnd,
    body: params.body,
    createdTs: now,
    updatedTs: now,
  };
  return [...state, comment];
}

export function updateComment(
  state: ReviewComment[],
  params: { id: string; body: string },
): ReviewComment[] {
  const now = Date.now();
  return state.map((c) =>
    c.id === params.id ? { ...c, body: params.body, updatedTs: now } : c,
  );
}

export function deleteComment(
  state: ReviewComment[],
  id: string,
): ReviewComment[] {
  return state.filter((c) => c.id !== id);
}

export function clearTurnComments(
  state: ReviewComment[],
  turnId: string,
): ReviewComment[] {
  return state.filter((c) => c.turnId !== turnId);
}

export function clearAllComments(): ReviewComment[] {
  return [];
}

/** Reset the internal ID counter (for tests). */
export function resetCommentIdCounter(): void {
  nextIdCounter = 1;
}
