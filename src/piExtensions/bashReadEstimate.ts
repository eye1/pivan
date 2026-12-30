import { parseShell } from "./toolBoundaryParser.ts";
import {
  recognizeBashReads,
  type BashReadCommand,
  type BashReadFilter,
  type BashReadOperand,
  type BashReadStep,
} from "./bashReadInference.ts";
import { loadReadSources, type ReadSource } from "./bashReadSources.ts";
import { applyStep, findText, splitLines, type ReadLine } from "./bashReadSteps.ts";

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
export type ReadOutput = { text: string; truncated: boolean; failed: boolean };

const MAX_DETAILS_BYTES = 64 * 1024;

function printedLines(sources: ReadSource[], cutBytes: boolean): Array<ReadLine[] | null> {
  const run = (lines: ReadLine[] | null, steps: BashReadStep[]) =>
    steps.reduce<ReadLine[] | null>(
      (current, step) => current && applyStep(current, step, cutBytes),
      lines,
    );
  const printed = sources.map(({ content, operand }, owner) =>
    content === null ? null : run(splitLines(content, owner), operand.steps),
  );
  const filters = new Map<number, BashReadFilter>();
  for (const { operand } of sources)
    for (const filter of operand.filters) filters.set(filter.id, filter);
  for (const { id, steps } of [...filters.values()].sort((a, b) => a.id - b.id)) {
    const members = sources.flatMap(({ operand }, i) =>
      operand.filters.some((filter) => filter.id === id) ? [i] : [],
    );
    const known = members.every((i) => printed[i]);
    const stream = known
      ? run(
          members.flatMap((i) => printed[i] ?? []),
          steps,
        )
      : null;
    const byOwner = new Map<number, ReadLine[]>(members.map((i) => [i, []]));
    for (const line of stream ?? []) byOwner.get(line.owner)?.push(line);
    for (const i of members) printed[i] = stream && (byOwner.get(i) ?? []);
  }
  return printed;
}

function lineSpan(operand: BashReadOperand, lines: ReadLine[]) {
  const selects = operand.steps.length > 0 || operand.filters.length > 0;
  const contiguous = lines.every((line, i) => !i || line.number === lines[i - 1].number + 1);
  return selects && lines.length && contiguous
    ? { startLine: lines[0].number, endLine: lines[lines.length - 1].number }
    : { startLine: null, endLine: null };
}

function requestedSpan(operand: BashReadOperand) {
  const steps = [...operand.steps, ...operand.filters.flatMap((filter) => filter.steps)];
  const [step] = steps;
  if (steps.length !== 1 || step.kind !== "lines" || step.ranges.length !== 1)
    return { startLine: null, endLine: null };
  const [[startLine, end]] = step.ranges;
  return { startLine, endLine: end === "$" ? null : end };
}

function sizeReads(sources: ReadSource[], output: ReadOutput): InferredRead[] {
  const cuts = sources.some(({ operand }) =>
    [...operand.steps, ...operand.filters.flatMap((filter) => filter.steps)].some(
      (step) => step.kind === "cut",
    ),
  );
  const variants = (cuts ? [false, true] : [false]).map((bytes) => printedLines(sources, bytes));
  const reads: InferredRead[] = [];
  let cursor = 0;
  sources.forEach(({ operand, path }, i) => {
    const base = { path, command: operand.command };
    const sure = !operand.conditional && !output.failed;
    if (!variants[0][i]) {
      if (sure) reads.push({ ...base, ...requestedSpan(operand), bytes: null, lines: null });
      return;
    }
    for (const variant of variants) {
      const lines = variant[i] ?? [];
      const text = lines.map((line) => line.text).join("");
      if (!text) {
        if (sure && !operand.filters.length)
          reads.push({ ...base, startLine: null, endLine: null, bytes: 0, lines: 0 });
        return;
      }
      const found = findText(text, output.text, cursor, output.truncated);
      if (!found) continue;
      cursor = found.end;
      const kept = found.clippedLines ? lines.slice(-found.clippedLines) : lines;
      reads.push({ ...base, ...lineSpan(operand, kept), bytes: found.bytes, lines: kept.length });
      return;
    }
  });
  return reads;
}

export async function inferBashReads(
  command: string,
  origin: InferenceOrigin | undefined,
  parserRoot: string | undefined,
  output: ReadOutput,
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
    const reads = sizeReads(await loadReadSources(operands), output);
    if (!reads.length) return undefined;
    const details: InferredReadsDetails = { schemaVersion: 1, reads };
    return JSON.stringify(details).length <= MAX_DETAILS_BYTES ? details : undefined;
  } catch {
    return undefined;
  }
}
