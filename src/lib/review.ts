import type { ReviewComment } from "../types";

// ── reviewComments — in-memory review comment CRUD ──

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
  return state.map((c) => (c.id === params.id ? { ...c, body: params.body, updatedTs: now } : c));
}

export function deleteComment(state: ReviewComment[], id: string): ReviewComment[] {
  return state.filter((c) => c.id !== id);
}

export function clearTurnComments(state: ReviewComment[], turnId: string): ReviewComment[] {
  return state.filter((c) => c.turnId !== turnId);
}

export function clearAllComments(): ReviewComment[] {
  return [];
}

export function resetCommentIdCounter(): void {
  nextIdCounter = 1;
}


// ── reviewSubmission — prompt formatter for review messages ──

import type { CockpitTurn } from "../types";
import { workspaceRelativePath } from "../utils";

const NOISE_PROMPTS = new Set(["agent started", "resuming after retry"]);

function isNoisePrompt(prompt: string | null | undefined): boolean {
  if (!prompt) return true;
  const trimmed = prompt.trim();
  if (trimmed.length === 0) return true;
  return NOISE_PROMPTS.has(trimmed.toLowerCase());
}

export function formatReviewMessage(
  turn: CockpitTurn,
  comments: ReviewComment[],
  workspaceRoot: string,
  overallBody?: string,
): string {
  const inlineComments = comments
    .filter((c) => c.lineStart !== null && c.filePath !== null)
    .sort((a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0));

  const byFile = new Map<string, ReviewComment[]>();
  for (const c of inlineComments) {
    const key = c.filePath!;
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key)!.push(c);
  }

  const fileGroups = [...byFile.entries()]
    .map(([path, fileComments]) => ({
      path,
      comments: fileComments.sort((a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0)),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const lines: string[] = [];
  const turnTime = new Date(turn.startedTs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  const promptPreview = turn.promptPreview?.trim();
  if (promptPreview && !isNoisePrompt(promptPreview)) {
    lines.push(
      `In your last turn (${turnTime}) you worked on: "${promptPreview}". Here is code review feedback:`,
    );
  } else {
    lines.push(
      `In your last turn (${turnTime}) you changed some files. Here is code review feedback:`,
    );
  }
  lines.push("");

  const effectiveOverall = overallBody?.trim();
  if (effectiveOverall) {
    lines.push("Overall:");
    lines.push(effectiveOverall);
    lines.push("");
  }

  for (const group of fileGroups) {
    const relPath = workspaceRelativePath(group.path, workspaceRoot);
    lines.push(relPath);
    for (const c of group.comments) {
      const lineLabel = `L${c.lineStart}`;
      const bodyLines = c.body.trim().split("\n");
      lines.push(`  ${lineLabel}: ${bodyLines[0]}`);
      for (let i = 1; i < bodyLines.length; i++) {
        lines.push(`       ${bodyLines[i]}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}
