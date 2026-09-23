import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { CockpitTurn, DiffRecord, EditRecord, SessionActivity } from "../shared/cockpitFacts";
import type { PiRpcDiffPayload } from "../types/piRpcDiff";
import {
  buildPiRpcDiffRecordId,
  canonicalizeDiffPath,
  diffPayloadIdentity,
} from "../shared/diffRecords";

interface ToolUseSnapshot {
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
}

interface MutableTurn {
  turnId: string;
  cockpitSessionId: number;
  startedTs: number;
  endedTs: number | null;
  status: "complete";
  promptPreview: string | null;
  files: Record<
    string,
    {
      path: string;
      firstEditTs: number;
      lastEditTs: number;
      edits: EditRecord[];
    }
  >;
}

export interface ResumedCockpitState {
  activity: SessionActivity;
  diffRecords: DiffRecord[];
}

function previewText(value: string, maxChars = 160): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path.trim() ? path : null;
}

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function writeContentFromInput(input: Record<string, unknown>): string | null {
  return stringField(input.content) ?? stringField(input.text);
}

function editPairsFromInput(input: unknown): Array<{ oldText: string; newText: string }> {
  const raw = input as Record<string, unknown> | null | undefined;
  if (!raw) return [];
  const candidates = [raw.edits, raw.replacements, raw.changes].filter(Array.isArray) as Array<
    unknown[]
  >;
  const pairs: Array<{ oldText: string; newText: string }> = [];

  for (const list of candidates) {
    for (const item of list) {
      const entry = item as Record<string, unknown> | null | undefined;
      if (!entry) continue;
      const oldText =
        stringField(entry.oldText) ?? stringField(entry.old_string) ?? stringField(entry.old);
      const newText =
        stringField(entry.newText) ?? stringField(entry.new_string) ?? stringField(entry.new);
      if (oldText !== null || newText !== null) {
        pairs.push({ oldText: oldText ?? "", newText: newText ?? "" });
      }
    }
  }

  const oldText = stringField(raw.oldText) ?? stringField(raw.old_string) ?? stringField(raw.old);
  const newText = stringField(raw.newText) ?? stringField(raw.new_string) ?? stringField(raw.new);
  if (oldText !== null || newText !== null)
    pairs.push({ oldText: oldText ?? "", newText: newText ?? "" });

  return pairs;
}

function inputPreviewDiffPayload(
  toolUse: ToolUseSnapshot,
  canonicalPath: string,
): PiRpcDiffPayload | null {
  const name = toolUse.name.toLowerCase();
  const raw = toolUse.input as Record<string, unknown> | null | undefined;
  if (!raw) return null;

  if (name === "write") {
    const content = writeContentFromInput(raw);
    if (content === null) return null;
    return {
      before: "",
      after: content,
      source: "pi-rpc",
      toolCallId: toolUse.id,
      toolName: toolUse.name,
      hunks: [
        {
          toolCallId: toolUse.id,
          toolName: toolUse.name,
          path: canonicalPath,
          beforeStartLine: null,
          beforeEndLine: null,
          afterStartLine: 1,
          afterEndLine: content ? content.split("\n").length : 1,
          oldText: "",
          newText: content,
          matchStatus: "input-preview",
        },
      ],
    };
  }

  if (name === "edit") {
    const pairs = editPairsFromInput(toolUse.input);
    if (pairs.length === 0) return null;
    const before = pairs.map((pair) => pair.oldText).join("\n");
    const after = pairs.map((pair) => pair.newText).join("\n");
    return {
      before,
      after,
      source: "pi-rpc",
      toolCallId: toolUse.id,
      toolName: toolUse.name,
      hunks: pairs.map((pair) => ({
        toolCallId: toolUse.id,
        toolName: toolUse.name,
        path: canonicalPath,
        beforeStartLine: null,
        beforeEndLine: null,
        afterStartLine: null,
        afterEndLine: null,
        oldText: pair.oldText,
        newText: pair.newText,
        matchStatus: "input-preview",
      })),
    };
  }

  return null;
}

function makeTurn(sessionId: number, ts: number, promptPreview: string | null): MutableTurn {
  return {
    turnId: `resume-turn-${sessionId}-${ts}`,
    cockpitSessionId: sessionId,
    startedTs: ts,
    endedTs: ts,
    status: "complete",
    promptPreview,
    files: {},
  };
}

function addTouchedFile(
  turn: MutableTurn,
  path: string,
  ts: number,
  edit: EditRecord | null,
): void {
  const existing = turn.files[path];
  turn.files[path] = {
    path,
    firstEditTs: existing?.firstEditTs ?? ts,
    lastEditTs: Math.max(existing?.lastEditTs ?? 0, ts),
    edits: edit ? [...(existing?.edits ?? []), edit] : (existing?.edits ?? []),
  };
  turn.endedTs = Math.max(turn.endedTs ?? ts, ts);
}

function makeDiffRecord({
  sessionId,
  rpcSessionId,
  turnId,
  path,
  ts,
  toolUse,
  diffPayload,
  fromResult,
}: {
  sessionId: number;
  rpcSessionId?: string;
  turnId: string;
  path: string;
  ts: number;
  toolUse: ToolUseSnapshot;
  diffPayload: PiRpcDiffPayload;
  fromResult: boolean;
}): DiffRecord {
  const source = fromResult
    ? diffPayload.source === "pi-rpc-tool-result-diff"
      ? "pi-rpc-tool-result-diff"
      : toolUse.name.toLowerCase() === "write"
        ? "pi-rpc-write-finalizer"
        : "pi-rpc-tool-result-diff"
    : "pi-rpc-input-preview";
  return {
    id: buildPiRpcDiffRecordId({
      sessionId,
      toolCallId: toolUse.id,
      path,
      payloadIdentity: diffPayloadIdentity(diffPayload),
    }),
    source,
    path,
    createdTs: ts,
    before: diffPayload.before,
    after: diffPayload.after,
    sessionId,
    ...(rpcSessionId ? { rpcSessionId } : {}),
    turnId,
    toolCallId: toolUse.id,
    toolName: toolUse.name,
    ...(diffPayload.hunks ? { hunks: diffPayload.hunks } : {}),
    meta: {
      isNewFile: diffPayload.before.length === 0 && diffPayload.after.length > 0,
      isDeleted: diffPayload.before.length > 0 && diffPayload.after.length === 0,
      notice: fromResult
        ? null
        : "Loaded from resumed session tool input; exact result diff was not available.",
    },
  };
}

export function deriveResumedCockpitStateFromPiActivity({
  entries,
  sessionId,
  rpcSessionId,
  workspaceRoot,
}: {
  entries: PiRpcActivityEntry[];
  sessionId: number;
  rpcSessionId?: string;
  workspaceRoot?: string | null;
}): ResumedCockpitState {
  const toolUses = new Map<string, ToolUseSnapshot>();
  const turns: MutableTurn[] = [];
  const diffRecords: DiffRecord[] = [];
  let currentTurn: MutableTurn | null = null;

  const ensureTurn = (ts: number): MutableTurn => {
    if (currentTurn) return currentTurn;
    currentTurn = makeTurn(sessionId, ts, null);
    turns.push(currentTurn);
    return currentTurn;
  };

  for (const entry of entries) {
    if (entry.type === "user-input") {
      currentTurn = makeTurn(sessionId, entry.ts, previewText(entry.text));
      turns.push(currentTurn);
      continue;
    }

    if (entry.type === "tool-use") {
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        path: toolInputPath(entry.input),
        ts: entry.ts,
      });
      continue;
    }

    if (entry.type !== "tool-result" || entry.isError) continue;
    const toolUse = toolUses.get(entry.toolUseId);
    const toolName = (entry.toolName ?? toolUse?.name ?? "").toLowerCase();
    if (toolName !== "edit" && toolName !== "write") continue;

    const rawPath = entry.filePath ?? toolUse?.path;
    if (!rawPath || !toolUse) continue;
    const canonicalPath = canonicalizeDiffPath(rawPath, workspaceRoot);
    const turn = ensureTurn(entry.ts);
    const fromResult = Boolean(entry.diffPayload);
    const diffPayload = entry.diffPayload ?? inputPreviewDiffPayload(toolUse, canonicalPath);

    if (!diffPayload) {
      addTouchedFile(turn, canonicalPath, entry.ts, null);
      continue;
    }

    const record = makeDiffRecord({
      sessionId,
      rpcSessionId,
      turnId: turn.turnId,
      path: canonicalPath,
      ts: entry.ts,
      toolUse,
      diffPayload,
      fromResult,
    });
    diffRecords.push(record);
    addTouchedFile(turn, canonicalPath, entry.ts, {
      ts: entry.ts,
      before: "",
      after: "",
      diffRecordId: record.id,
      source: diffPayload.source,
      toolCallId: toolUse.id,
      toolName: toolUse.name,
      ...(diffPayload.hunks ? { hunks: diffPayload.hunks } : {}),
    });
  }

  return {
    activity: {
      editingNowPath: null,
      currentTurnId: null,
      turns: turns
        .filter((turn) => Object.keys(turn.files).length > 0)
        .map((turn): CockpitTurn => ({ ...turn }))
        .sort((left, right) => right.startedTs - left.startedTs),
    },
    diffRecords,
  };
}
