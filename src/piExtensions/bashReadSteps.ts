import type { BashReadStep } from "./bashReadCommands.ts";

export type ReadLine = { text: string; owner: number; number: number };

export function splitLines(content: string, owner: number): ReadLine[] {
  const lines: ReadLine[] = [];
  for (let start = 0; start < content.length;) {
    const newline = content.indexOf("\n", start);
    const end = newline < 0 ? content.length : newline + 1;
    lines.push({ text: content.slice(start, end), owner, number: lines.length + 1 });
    start = end;
  }
  return lines;
}

function takeBytes(lines: ReadLine[], count: number, fromEnd: boolean): ReadLine[] {
  const ordered = fromEnd ? [...lines].reverse() : lines;
  const kept: ReadLine[] = [];
  let left = count;
  for (const line of ordered) {
    if (left <= 0) break;
    const size = Buffer.byteLength(line.text);
    if (size <= left) kept.push(line);
    else {
      const bytes = Buffer.from(line.text);
      const part = fromEnd ? bytes.subarray(size - left) : bytes.subarray(0, left);
      kept.push({ ...line, text: part.toString("utf8") });
    }
    left -= size;
  }
  return fromEnd ? kept.reverse() : kept;
}

export function applyStep(
  lines: ReadLine[],
  step: BashReadStep,
  cutBytes: boolean,
): ReadLine[] | null {
  switch (step.kind) {
    case "lines": {
      const kept: ReadLine[] = [];
      lines.forEach((line, index) => {
        for (const [start, end] of step.ranges)
          if (index + 1 >= start && (end === "$" || index + 1 <= end)) kept.push(line);
      });
      return kept;
    }
    case "tail":
      return lines.slice(-step.count);
    case "headBytes":
      return takeBytes(lines, step.count, false);
    case "tailBytes":
      return takeBytes(lines, step.count, true);
    case "fromByte": {
      const total = lines.reduce((sum, line) => sum + Buffer.byteLength(line.text), 0);
      return takeBytes(lines, total - step.byte + 1, true);
    }
    case "cut": {
      const end = step.to === "$" ? undefined : step.to;
      return lines.map((line) => {
        const body = line.text.endsWith("\n") ? line.text.slice(0, -1) : line.text;
        const cut = cutBytes
          ? Buffer.from(body)
              .subarray(step.from - 1, end)
              .toString("utf8")
          : Array.from(body)
              .slice(step.from - 1, end)
              .join("");
        return { ...line, text: `${cut}\n` };
      });
    }
    case "number": {
      let number = 0;
      return lines.map((line) => ({
        ...line,
        text:
          step.blanks || line.text !== "\n"
            ? `${String(++number).padStart(6)}\t${line.text}`
            : `      \t${line.text}`,
      }));
    }
    case "section":
      return null;
  }
}

export type FoundText = { bytes: number; end: number; clippedLines?: number };

function found(length: number, newlines: number, output: string, start: number): FoundText {
  let end = start + length;
  for (let i = 0; i < newlines && output[end] === "\n"; i++) end++;
  return { bytes: Buffer.byteLength(output.slice(start, end)), end };
}

export function findText(
  text: string,
  output: string,
  from: number,
  clipped: boolean,
): FoundText | null {
  const body = text.replace(/\n+$/, "");
  const newlines = text.length - body.length;
  const at = output.indexOf(body, from);
  if (at >= 0) return found(body.length, newlines, output, at);
  if (!clipped || from !== 0) return null;
  const last = body.split("\n").slice(-3).join("\n");
  const tail = last.trim() ? output.indexOf(last) : -1;
  if (tail < 0) return null;
  const kept = output.slice(0, tail + last.length);
  if (!body.endsWith(kept)) return null;
  return { ...found(kept.length, newlines, output, 0), clippedLines: kept.split("\n").length };
}
