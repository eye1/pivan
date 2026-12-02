// Estimated file reads recognised in a successful Bash call by Pivan's Bash
// delegate. Display evidence only: sizes come from the file and line range at
// execution time, never from returned output, and are kept apart from exact reads.
type InferredReadCommand = "cat" | "nl" | "head" | "tail" | "sed" | "awk";
export interface InferredRead {
  path: string;
  command: InferredReadCommand;
  startLine: number | null;
  endLine: number | null;
  bytes: number | null;
  lines: number | null;
}

const COMMANDS = new Set<string>(["cat", "nl", "head", "tail", "sed", "awk"]);
const MAX_READS = 256;

function count(value: unknown, positive = false): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= (positive ? 1 : 0)
    ? value
    : undefined;
}

/** Strict parse of a native-validated wire value; anything malformed yields none. */
export function parseInferredReads(value: unknown): InferredRead[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_READS) return undefined;
  const reads: InferredRead[] = [];
  for (const raw of value as Array<Record<string, unknown> | null>) {
    const path = raw?.path;
    const command = raw?.command;
    const startLine = count(raw?.startLine, true);
    const endLine = count(raw?.endLine, true);
    const bytes = count(raw?.bytes);
    const lines = count(raw?.lines);
    if (
      typeof path !== "string" ||
      !path.startsWith("/") ||
      path.split("/").includes("..") ||
      typeof command !== "string" ||
      !COMMANDS.has(command) ||
      startLine === undefined ||
      endLine === undefined ||
      bytes === undefined ||
      lines === undefined
    )
      return undefined;
    reads.push({
      path,
      command: command as InferredReadCommand,
      startLine,
      endLine,
      bytes,
      lines,
    });
  }
  return reads;
}
