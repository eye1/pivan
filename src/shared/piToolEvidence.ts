import type { PiRpcActivityEntry, PiRpcActivityHydrateRef } from "./piActivity";
import type { InferredRead } from "./inferredReads";

/** Lightweight recorded facts only. UI row keys are deliberately not raw tool IDs. */
export interface ToolCallEvidence {
  toolUseId: string | null;
  inputRef: PiRpcActivityHydrateRef | null;
  resultRef: PiRpcActivityHydrateRef | null;
  exactResultBytes: number | null;
  durationMs: number | null;
  durationBasis: "native-execution" | "observed" | null;
  conflictingHydration?: { toolUseId: string; reference: PiRpcActivityHydrateRef | null };
}

export interface ReadArguments {
  path?: string;
  offset?: number | null;
  limit?: number | null;
}

export interface ReadContribution extends ToolCallEvidence {
  name: string | null;
  ts: number;
  status: "done" | "error" | "pending";
  path: string | null;
  offset: number | null | "unavailable";
  limit: number | null | "unavailable";
  returnedBytes: number | null;
  /** Present only for reads estimated from a Bash command; never exact returned bytes. */
  inferred?: {
    command: InferredRead["command"];
    startLine: number | null;
    endLine: number | null;
    estimatedBytes: number | null;
    lines: number | null;
  };
}

function finiteMeasurement(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

export function recordedReadArguments(input: unknown): ReadArguments {
  if (!input || typeof input !== "object") return {};
  const raw = input as Record<string, unknown>;
  const path = raw.file_path ?? raw.path;
  const result: ReadArguments = typeof path === "string" ? { path } : {};
  for (const key of ["offset", "limit"] as const) {
    const value = raw[key];
    if (value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0))
      result[key] = value;
  }
  return result;
}

type InputEvidence = {
  id: string;
  name?: string;
  input: unknown;
  hydrateRef?: PiRpcActivityHydrateRef;
};

function resultMeasurements(
  entry: PiRpcActivityEntry,
  original: PiRpcActivityEntry | undefined,
): Pick<ToolCallEvidence, "exactResultBytes" | "durationMs" | "durationBasis"> {
  const result =
    entry.type === "tool-result" ||
    (entry.type === "compact" && entry.originalType === "tool-result")
      ? entry
      : null;
  const hydrated = original?.type === "tool-result" ? original : null;
  const durationMs =
    finiteMeasurement(result?.durationMs) ?? finiteMeasurement(hydrated?.durationMs);
  return {
    exactResultBytes:
      finiteMeasurement(result?.exactResultBytes ?? result?.readSize?.bytes) ??
      finiteMeasurement(hydrated?.exactResultBytes ?? hydrated?.readSize?.bytes),
    durationMs,
    durationBasis:
      durationMs === null ? null : (result?.durationBasis ?? hydrated?.durationBasis ?? "observed"),
  };
}

export function toolCallEvidence(
  entry: PiRpcActivityEntry,
  input?: InputEvidence | null,
): ToolCallEvidence {
  const original =
    entry.type === "compact"
      ? entry.hydratedEntry?.type === entry.originalType
        ? entry.hydratedEntry
        : undefined
      : entry;
  const ref = "hydrateRef" in entry ? entry.hydrateRef : undefined;
  const originalRef = original && "hydrateRef" in original ? original.hydrateRef : undefined;
  const isInput =
    entry.type === "tool-use" || (entry.type === "compact" && entry.originalType === "tool-use");
  const toolUseId =
    entry.type === "tool-use" || entry.type === "tool-call-streaming"
      ? entry.id
      : entry.type === "tool-result"
        ? entry.toolUseId
        : entry.type === "compact"
          ? (entry.toolUseId ??
            (original?.type === "tool-result"
              ? original.toolUseId
              : original?.type === "tool-use"
                ? original.id
                : undefined) ??
            ref?.toolUseId)
          : undefined;
  const originalId =
    original?.type === "tool-result"
      ? original.toolUseId
      : original?.type === "tool-use"
        ? original.id
        : null;
  const conflictingHydration = Boolean(toolUseId && originalId && toolUseId !== originalId);
  const matchedOriginalRef = conflictingHydration ? null : originalRef;
  return {
    ...resultMeasurements(entry, original),
    toolUseId: toolUseId || input?.id || null,
    inputRef: isInput ? (ref ?? matchedOriginalRef ?? null) : (input?.hydrateRef ?? null),
    resultRef: isInput ? null : (ref ?? matchedOriginalRef ?? null),
    ...(conflictingHydration && originalId
      ? { conflictingHydration: { toolUseId: originalId, reference: originalRef ?? null } }
      : {}),
  };
}

export function readContribution(
  entry: PiRpcActivityEntry,
  input: InputEvidence | null,
  path: string | null,
  returnedBytes: number | null,
  pending = false,
): ReadContribution {
  const original = entry.type === "compact" ? entry.hydratedEntry : entry;
  const result =
    original?.type === "tool-result" ? original : entry.type === "compact" ? entry : null;
  const args = recordedReadArguments(input?.input);
  return {
    ...toolCallEvidence(entry, input),
    name: original?.type === "tool-use" ? original.name : (result?.toolName ?? input?.name ?? null),
    ts: entry.ts,
    status: pending ? "pending" : result?.isError ? "error" : "done",
    path,
    offset: args.offset === undefined ? "unavailable" : args.offset,
    limit: args.limit === undefined ? "unavailable" : args.limit,
    returnedBytes:
      typeof returnedBytes === "number" && Number.isFinite(returnedBytes) && returnedBytes >= 0
        ? returnedBytes
        : null,
  };
}

/** Inferred Bash reads of a successful result, from its live, compact or hydrated form. */
export function inferredReadsOf(entry: PiRpcActivityEntry): InferredRead[] {
  if (entry.type === "tool-result") return entry.isError ? [] : (entry.inferredReads ?? []);
  if (entry.type !== "compact" || entry.originalType !== "tool-result") return [];
  const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
  if (hydrated?.isError ?? entry.isError) return [];
  return entry.inferredReads ?? hydrated?.inferredReads ?? [];
}

/** One estimated read attributed to its source Bash call. */
export function inferredReadContribution(
  entry: PiRpcActivityEntry,
  input: InputEvidence | null,
  read: InferredRead,
): ReadContribution {
  return {
    ...toolCallEvidence(entry, input),
    // The Bash output size is not this file's size.
    exactResultBytes: null,
    name:
      input?.name ??
      (entry.type === "tool-result" || entry.type === "compact" ? entry.toolName : undefined) ??
      "bash",
    ts: entry.ts,
    status: "done",
    path: read.path,
    offset: "unavailable",
    limit: "unavailable",
    returnedBytes: null,
    inferred: {
      command: read.command,
      startLine: read.startLine,
      endLine: read.endLine,
      estimatedBytes: read.bytes,
      lines: read.lines,
    },
  };
}
