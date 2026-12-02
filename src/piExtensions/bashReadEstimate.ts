// Estimated sizes for recognised Bash file reads, attached to the Bash result as
// additive Pivan display metadata. Fails open: any problem yields no inferred reads.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { parseShell } from "./toolBoundaryParser.ts";
import {
  recognizeBashReads,
  type BashReadCommand,
  type BashReadOperand,
} from "./bashReadInference.ts";

type InferredRead = {
  path: string;
  command: BashReadCommand;
  startLine: number | null;
  endLine: number | null;
  bytes: number | null;
  lines: number | null;
};
export type InferredReadsDetails = { schemaVersion: 1; reads: InferredRead[] };
export type InferenceOrigin = {
  cwd: string;
  values?: Record<string, string>;
  pathAliases?: Record<string, string>;
};

const MAX_FILE_READ_BYTES = 4 * 1024 * 1024;
const MAX_CALL_READ_BYTES = 16 * 1024 * 1024;
const MAX_DETAILS_BYTES = 64 * 1024;
const MAX_PATH_CHARS = 4096;

type Budget = { remaining: number };

/** Regular file contents within budget, or its size alone when over budget. */
async function readRegularFile(
  path: string,
  wantContent: boolean,
  budget: Budget,
): Promise<{ size: number; content: Buffer | null } | null> {
  // O_NOFOLLOW: a final-component symlink is not resolved; O_NONBLOCK: FIFOs never hang.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return null;
    const size = stat.size;
    if (!wantContent || size > MAX_FILE_READ_BYTES || size > budget.remaining)
      return { size, content: null };
    budget.remaining -= size;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(buffer, offset, size - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { size, content: buffer.subarray(0, offset) };
  } finally {
    await file.close();
  }
}

/** Byte offsets where each line starts, plus total length as a sentinel. */
function lineStarts(content: Buffer): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i++)
    if (content[i] === 0x0a && i + 1 < content.length) starts.push(i + 1);
  if (content.length === 0) starts.pop();
  starts.push(content.length);
  return starts;
}

/** Bytes and line count for 1-based inclusive [start, end] against known lines. */
function sliceSize(starts: number[], start: number, end: number): { bytes: number; lines: number } {
  const total = starts.length - 1;
  const first = Math.min(start, total + 1);
  const last = Math.min(end, total);
  if (last < first) return { bytes: 0, lines: 0 };
  return { bytes: starts[last] - starts[first - 1], lines: last - first + 1 };
}

async function estimateOperand(
  read: BashReadOperand,
  budget: Budget,
): Promise<InferredRead | null> {
  const range = read.range;
  const file = await readRegularFile(read.path, true, budget);
  if (!file) return null;
  const base = { path: read.path, command: read.command };
  const starts = file.content ? lineStarts(file.content) : null;
  const totalLines = starts ? starts.length - 1 : null;
  if (range.kind === "whole")
    return { ...base, startLine: null, endLine: null, bytes: file.size, lines: totalLines };
  if (range.kind === "tail") {
    if (!starts || totalLines === null)
      return { ...base, startLine: null, endLine: null, bytes: null, lines: null };
    const start = Math.max(1, totalLines - range.count + 1);
    const size = sliceSize(starts, start, totalLines);
    return {
      ...base,
      startLine: totalLines ? start : null,
      endLine: totalLines || null,
      ...size,
    };
  }
  const startLine = Math.min(...range.ranges.map(([start]) => start));
  const ends = range.ranges.map(([, end]) => end);
  const endLine = ends.includes("$")
    ? totalLines
    : Math.max(...ends.filter((end): end is number => end !== "$"));
  if (!starts || totalLines === null)
    return { ...base, startLine, endLine, bytes: null, lines: null };
  let bytes = 0;
  let lines = 0;
  for (const [start, end] of range.ranges) {
    const size = sliceSize(starts, start, end === "$" ? totalLines : end);
    bytes += size.bytes;
    lines += size.lines;
  }
  return { ...base, startLine, endLine, bytes, lines };
}

/** Sizes for recognised operands; missing, non-regular and unreadable files are dropped. */
async function estimateBashReads(operands: BashReadOperand[]): Promise<InferredRead[]> {
  const budget = { remaining: MAX_CALL_READ_BYTES };
  const result: InferredRead[] = [];
  for (const operand of operands) {
    if (operand.path.length > MAX_PATH_CHARS) continue;
    try {
      const read = await estimateOperand(operand, budget);
      if (read) result.push(read);
    } catch {
      /* Missing, denied, symlinked or vanished: no inferred read for this operand. */
    }
  }
  return result;
}

/**
 * Details for one successful Bash invocation, or undefined. The origin must come
 * from the invocation's own receipt so the cwd and literals are actual, not guessed.
 */
export async function inferBashReads(
  command: string,
  origin: InferenceOrigin | undefined,
  parserRoot: string | undefined,
): Promise<InferredReadsDetails | undefined> {
  try {
    if (!origin?.cwd?.startsWith("/")) return undefined;
    const parsed = await parseShell(command, parserRoot);
    if (parsed.outcome !== "parsed") return undefined;
    const operands = recognizeBashReads(parsed.root, {
      cwd: origin.cwd,
      literals: origin.values ?? {},
      pathAliases: origin.pathAliases ?? {},
    });
    if (!operands.length) return undefined;
    const reads = await estimateBashReads(operands);
    if (!reads.length) return undefined;
    const details: InferredReadsDetails = { schemaVersion: 1, reads };
    return JSON.stringify(details).length <= MAX_DETAILS_BYTES ? details : undefined;
  } catch {
    return undefined;
  }
}
