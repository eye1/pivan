/**
 * Inlined edit-diff utilities from @earendil-works/pi-coding-agent.
 * Copied to avoid depending on internal module paths that may change.
 */
import * as Diff from "diff";
import { readFile, access as accessAsync, constants as fsConstants } from "node:fs/promises";
import { resolve, isAbsolute } from "node:path";

export function normalizeToLF(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function stripBom(content: string): { bom: string; text: string } {
  return content.startsWith("\uFEFF")
    ? { bom: "\uFEFF", text: content.slice(1) }
    : { bom: "", text: content };
}

function normalizeForFuzzyMatch(text: string): string {
  return text
    .normalize("NFKC")
    .split("\n").map((line) => line.trimEnd()).join("\n")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");
}

function fuzzyFindText(content: string, oldText: string) {
  const exactIndex = content.indexOf(oldText);
  if (exactIndex !== -1) {
    return { found: true, index: exactIndex, matchLength: oldText.length, usedFuzzyMatch: false, contentForReplacement: content };
  }
  const fuzzyContent = normalizeForFuzzyMatch(content);
  const fuzzyOldText = normalizeForFuzzyMatch(oldText);
  const fuzzyIndex = fuzzyContent.indexOf(fuzzyOldText);
  if (fuzzyIndex === -1) {
    return { found: false, index: -1, matchLength: 0, usedFuzzyMatch: false, contentForReplacement: content };
  }
  return { found: true, index: fuzzyIndex, matchLength: fuzzyOldText.length, usedFuzzyMatch: true, contentForReplacement: fuzzyContent };
}

function countOccurrences(content: string, oldText: string): number {
  const fuzzyContent = normalizeForFuzzyMatch(content);
  const fuzzyOldText = normalizeForFuzzyMatch(oldText);
  return fuzzyContent.split(fuzzyOldText).length - 1;
}

function applyEditsToNormalizedContent(
  normalizedContent: string,
  edits: Array<{ oldText: string; newText: string }>,
  path: string,
): { baseContent: string; newContent: string } {
  const normalizedEdits = edits.map((edit) => ({
    oldText: normalizeToLF(edit.oldText),
    newText: normalizeToLF(edit.newText),
  }));
  for (let i = 0; i < normalizedEdits.length; i++) {
    if (normalizedEdits[i].oldText.length === 0) {
      throw new Error(`edits[${i}].oldText must not be empty in ${path}.`);
    }
  }
  const baseContent = normalizedEdits.some((e) => {
    const m = fuzzyFindText(normalizedContent, e.oldText);
    return m.usedFuzzyMatch;
  }) ? normalizeForFuzzyMatch(normalizedContent) : normalizedContent;

  const matchedEdits: Array<{ editIndex: number; matchIndex: number; matchLength: number; newText: string }> = [];
  for (let i = 0; i < normalizedEdits.length; i++) {
    const edit = normalizedEdits[i];
    const matchResult = fuzzyFindText(baseContent, edit.oldText);
    if (!matchResult.found) throw new Error(`Could not find edits[${i}] in ${path}.`);
    const occ = countOccurrences(baseContent, edit.oldText);
    if (occ > 1) throw new Error(`Found ${occ} occurrences of edits[${i}] in ${path}.`);
    matchedEdits.push({ editIndex: i, matchIndex: matchResult.index, matchLength: matchResult.matchLength, newText: edit.newText });
  }
  matchedEdits.sort((a, b) => a.matchIndex - b.matchIndex);
  for (let i = 1; i < matchedEdits.length; i++) {
    if (matchedEdits[i - 1].matchIndex + matchedEdits[i - 1].matchLength > matchedEdits[i].matchIndex) {
      throw new Error(`edits[${matchedEdits[i - 1].editIndex}] and edits[${matchedEdits[i].editIndex}] overlap in ${path}.`);
    }
  }
  let newContent = baseContent;
  for (let i = matchedEdits.length - 1; i >= 0; i--) {
    const edit = matchedEdits[i];
    newContent = newContent.substring(0, edit.matchIndex) + edit.newText + newContent.substring(edit.matchIndex + edit.matchLength);
  }
  if (baseContent === newContent) {
    throw new Error(`No changes made to ${path}.`);
  }
  return { baseContent, newContent };
}

export function generateDiffString(oldContent: string, newContent: string, contextLines = 4): string {
  const parts = Diff.diffLines(oldContent, newContent);
  const output: string[] = [];
  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");
  const maxLineNum = Math.max(oldLines.length, newLines.length);
  const lineNumWidth = String(maxLineNum).length;
  let oldLineNum = 1;
  let newLineNum = 1;
  let lastWasChange = false;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const raw = part.value.split("\n");
    if (raw[raw.length - 1] === "") raw.pop();

    if (part.added || part.removed) {
      for (const line of raw) {
        if (part.added) {
          output.push(`+${String(newLineNum).padStart(lineNumWidth, " ")} ${line}`);
          newLineNum++;
        } else {
          output.push(`-${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
          oldLineNum++;
        }
      }
      lastWasChange = true;
    } else {
      const nextPartIsChange = i < parts.length - 1 && (parts[i + 1].added || parts[i + 1].removed);
      const hasLeadingChange = lastWasChange;
      const hasTrailingChange = nextPartIsChange;

      if (hasLeadingChange && hasTrailingChange) {
        if (raw.length <= contextLines * 2) {
          for (const line of raw) {
            output.push(` ${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
            oldLineNum++; newLineNum++;
          }
        } else {
          for (const line of raw.slice(0, contextLines)) {
            output.push(` ${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
            oldLineNum++; newLineNum++;
          }
          const skipped = raw.length - 2 * contextLines;
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skipped; newLineNum += skipped;
          for (const line of raw.slice(raw.length - contextLines)) {
            output.push(` ${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
            oldLineNum++; newLineNum++;
          }
        }
      } else if (hasLeadingChange) {
        const shown = raw.slice(0, contextLines);
        const skipped = raw.length - shown.length;
        for (const line of shown) {
          output.push(` ${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
          oldLineNum++; newLineNum++;
        }
        if (skipped > 0) {
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skipped; newLineNum += skipped;
        }
      } else if (hasTrailingChange) {
        const skipped = Math.max(0, raw.length - contextLines);
        if (skipped > 0) {
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skipped; newLineNum += skipped;
        }
        for (const line of raw.slice(skipped)) {
          output.push(` ${String(oldLineNum).padStart(lineNumWidth, " ")} ${line}`);
          oldLineNum++; newLineNum++;
        }
      } else {
        oldLineNum += raw.length;
        newLineNum += raw.length;
      }
      lastWasChange = false;
    }
  }
  return output.join("\n");
}

function resolveToCwd(filePath: string, cwd: string): string {
  if (isAbsolute(filePath)) return filePath;
  return resolve(cwd, filePath);
}

export async function computeEditsDiff(
  filePath: string,
  edits: Array<{ oldText: string; newText: string }>,
  cwd: string,
): Promise<string | { error: string }> {
  const absolutePath = resolveToCwd(filePath, cwd);
  try {
    try { await accessAsync(absolutePath, fsConstants.R_OK); } catch (error) {
      const msg = error instanceof Error && "code" in error ? `Error code: ${(error as NodeJS.ErrnoException).code}` : String(error);
      return { error: `Could not edit file: ${filePath}. ${msg}.` };
    }
    const rawContent = await readFile(absolutePath, "utf-8");
    const { text: content } = stripBom(rawContent);
    const normalizedContent = normalizeToLF(content);
    const { baseContent, newContent } = applyEditsToNormalizedContent(normalizedContent, edits, absolutePath);
    return generateDiffString(baseContent, newContent);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
