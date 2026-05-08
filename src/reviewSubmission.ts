import type { CockpitTurn, ReviewComment } from "./types";
import { workspaceRelativePath } from "./utils";

// ---------------------------------------------------------------------------
// Prompt formatter — T031 Phase 4
//
// Formats inline comments for a single turn into a cohesive review message
// suitable for pasting into the active agent terminal.
// ---------------------------------------------------------------------------

interface FileGroup {
  path: string;
  comments: ReviewComment[];
}

export function formatReviewMessage(
  turn: CockpitTurn,
  comments: ReviewComment[],
  workspaceRoot: string,
): string {
  const inlineComments = comments
    .filter((c) => c.lineStart !== null && c.filePath !== null)
    .sort((a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0));

  const overallComment = comments.find(
    (c) => c.lineStart === null && c.filePath === null,
  );

  // Group by file
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of inlineComments) {
    const key = c.filePath!;
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key)!.push(c);
  }

  const fileGroups: FileGroup[] = [...byFile.entries()]
    .map(([path, fileComments]) => ({
      path,
      comments: fileComments.sort(
        (a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0),
      ),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const lines: string[] = [];

  lines.push(
    "Code review feedback. Please address the following comments and report back per item.",
  );
  lines.push("");

  // Context
  const turnTime = new Date(turn.startedTs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const promptPreview = turn.promptPreview?.trim();
  if (promptPreview) {
    lines.push(`Context: turn started ${turnTime}, prompt: "${promptPreview}"`);
  } else {
    lines.push(`Context: turn started ${turnTime}`);
  }
  lines.push("");

  // Overall comment
  if (overallComment && overallComment.body.trim()) {
    lines.push("Overall:");
    lines.push(overallComment.body.trim());
    lines.push("");
  }

  // Inline comments grouped by file
  for (const group of fileGroups) {
    const relPath = workspaceRelativePath(group.path, workspaceRoot);
    lines.push(relPath);
    for (const c of group.comments) {
      const lineLabel =
        c.lineStart === c.lineEnd || !c.lineEnd
          ? `L${c.lineStart}`
          : `L${c.lineStart}-${c.lineEnd}`;
      // Indent continuation lines for multi-line comment bodies
      const bodyLines = c.body.trim().split("\n");
      lines.push(`  ${lineLabel}: ${bodyLines[0]}`);
      for (let i = 1; i < bodyLines.length; i++) {
        lines.push(`       ${bodyLines[i]}`);
      }
    }
    lines.push("");
  }

  lines.push("Once changes are made, summarize what you did per comment.");
  lines.push("");

  return lines.join("\n");
}
