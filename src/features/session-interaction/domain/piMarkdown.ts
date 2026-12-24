import { parseChangeSize } from "../../../shared/changeSize";
import type { HandoffChangeSize } from "./handoffChangeSizes";

export type PiMarkdownFileReferenceResolver = (token: string) => string | null | undefined;

export function createPiMarkdownFileReferenceResolver(
  paths: readonly (string | null | undefined)[],
): PiMarkdownFileReferenceResolver {
  const knownPaths = new Map<string, string | null>();
  for (const path of paths) {
    if (!path) continue;
    const token = path.split("/").pop()?.trim();
    if (!token) continue;
    const existing = knownPaths.get(token);
    knownPaths.set(token, existing && existing !== path ? null : path);
  }
  return (token) => knownPaths.get(token) ?? null;
}

type TableAlignment = "left" | "center" | "right" | undefined;

function splitTableRow(line: string): string[] | null {
  const cells: string[] = [];
  let cell = "";
  let hasPipe = false;
  let startsWithPipe = false;
  let endsWithPipe = false;
  const text = line.trim();
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && index + 1 < text.length) {
      const next = text[++index];
      cell += next === "|" ? next : `\\${next}`;
      endsWithPipe = false;
    } else if (char === "`") {
      let end = index + 1;
      while (text[end] === "`") end += 1;
      const marker = text.slice(index, end);
      const close = text.indexOf(marker, end);
      if (close !== -1) {
        cell += text.slice(index, close + marker.length);
        index = close + marker.length - 1;
      } else {
        cell += marker;
        index = end - 1;
      }
      endsWithPipe = false;
    } else if (char === "|") {
      hasPipe = true;
      if (index === 0) startsWithPipe = true;
      cells.push(cell.trim());
      cell = "";
      endsWithPipe = true;
    } else {
      cell += char;
      endsWithPipe = false;
    }
  }
  if (!hasPipe) return null;
  cells.push(cell.trim());
  if (startsWithPipe) cells.shift();
  if (endsWithPipe) cells.pop();
  return cells.length ? cells : null;
}

function isTableBlockBoundary(line: string): boolean {
  return /^\s*(?:$|`{3,}|~{3,}|#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(line);
}

export function parsePiMarkdownTable(lines: readonly string[], start: number) {
  if (isTableBlockBoundary(lines[start])) return null;
  const headers = splitTableRow(lines[start]);
  const delimiters = splitTableRow(lines[start + 1] ?? "");
  if (!headers || !delimiters || headers.length !== delimiters.length) return null;
  if (!delimiters.every((cell) => /^:?-{3,}:?$/.test(cell))) return null;
  const alignments: TableAlignment[] = delimiters.map((cell) =>
    cell.endsWith(":")
      ? cell.startsWith(":")
        ? "center"
        : "right"
      : cell.startsWith(":")
        ? "left"
        : undefined,
  );
  const rows: string[][] = [];
  let nextLine = start + 2;
  while (nextLine < lines.length && !isTableBlockBoundary(lines[nextLine])) {
    const cells = splitTableRow(lines[nextLine]);
    if (!cells) break;
    rows.push(headers.map((_, column) => cells[column] ?? ""));
    nextLine += 1;
  }
  return { headers, alignments, rows, nextLine };
}

function parseHandoffChangeSizes(text: string): HandoffChangeSize[] | null {
  try {
    const rows: unknown = JSON.parse(text);
    if (!Array.isArray(rows)) return null;
    const result = [];
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.number) || row.number < 1) return null;
      const size = parseChangeSize(row.changeSize);
      if (!size) return null;
      result.push({ number: row.number, size });
    }
    return result;
  } catch {
    return null;
  }
}

export function parsePiTaskHandoff(lines: readonly string[], start: number) {
  const heading = /^## Task handoff(?: <!-- pivan-task-handoff: ([a-z-]+) -->)?$/.exec(
    lines[start],
  );
  if (!heading) return null;
  const done = heading[1] === "done";
  const defaultOpen = done || heading[1] === "cancelled";
  let nextLine = start + 1;
  let codeFence = "";
  let needsYouStart = -1;
  let changeSizeStart = -1;
  let changeSizeEnd = -1;
  for (; nextLine < lines.length; nextLine += 1) {
    const line = lines[nextLine];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (codeFence) {
      if (
        fence?.[0] === codeFence[0] &&
        fence.length >= codeFence.length &&
        line.trim() === fence
      ) {
        codeFence = "";
        if (changeSizeStart > changeSizeEnd) changeSizeEnd = nextLine;
      }
    } else if (fence) {
      codeFence = fence;
      if (done && line === "```pivan-change-size") changeSizeStart = nextLine;
    } else if (/^#{1,2}\s/.test(line)) {
      break;
    } else if (defaultOpen && needsYouStart === -1 && line === "<!-- pivan-needs-you -->") {
      needsYouStart = nextLine;
    }
  }
  const blockEnd = needsYouStart > changeSizeEnd ? needsYouStart : nextLine;
  const changeSizes =
    changeSizeEnd > changeSizeStart &&
    lines.slice(changeSizeEnd + 1, blockEnd).every((line) => !line.trim())
      ? parseHandoffChangeSizes(lines.slice(changeSizeStart + 1, changeSizeEnd).join("\n"))
      : null;
  const contentEnd = changeSizes ? changeSizeStart : nextLine;
  return {
    text: lines
      .slice(start + 1, needsYouStart < 0 ? contentEnd : Math.min(needsYouStart, contentEnd))
      .join("\n"),
    needsYou:
      needsYouStart < 0
        ? ""
        : lines
            .slice(needsYouStart + 1, contentEnd < needsYouStart ? nextLine : contentEnd)
            .join("\n"),
    embeddedChangeSizes: changeSizes,
    done,
    defaultOpen,
    nextLine,
  };
}

export function hasUnsafePiMarkdownProtocol(href: string) {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:\/\//i.test(href) && !/^file:\/\//i.test(href)
  );
}

export function splitRawPiMarkdownUrlMatch(rawUrl: string) {
  const trailingPunctuationMatch = /[.,;:!?]+$/.exec(rawUrl);
  const trailingPunctuation = trailingPunctuationMatch?.[0] ?? "";
  return {
    href: trailingPunctuation ? rawUrl.slice(0, -trailingPunctuation.length) : rawUrl,
    trailingPunctuation,
  };
}
