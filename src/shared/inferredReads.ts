import type { PiRpcActivityEntry } from "./piActivity";

type InferredReadCommand = "cat" | "nl" | "head" | "tail" | "sed" | "awk";
export interface InferredRead {
  path: string;
  command: InferredReadCommand;
  startLine: number | null;
  endLine: number | null;
  bytes: number | null;
  lines: number | null;
}

export function inferredReadsOf(entry: PiRpcActivityEntry): InferredRead[] {
  if (entry.type === "tool-result") return entry.isError ? [] : (entry.inferredReads ?? []);
  if (entry.type !== "compact" || entry.originalType !== "tool-result") return [];
  const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
  if (hydrated?.isError ?? entry.isError) return [];
  return entry.inferredReads ?? hydrated?.inferredReads ?? [];
}

const COMMANDS = new Set<string>(["cat", "nl", "head", "tail", "sed", "awk"]);
const MAX_READS = 256;

function count(value: unknown, positive = false): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= (positive ? 1 : 0)
    ? value
    : undefined;
}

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
