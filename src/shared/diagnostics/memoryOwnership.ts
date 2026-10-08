import type { EditRecord } from "../cockpitFacts";
import type { OpenTab } from "../editorTabs";

export const MEMORY_OWNERSHIP_SCAN_LIMITS = {
  tabs: 512,
  indexedDiffRecords: 10_000,
  agentDiffSnapshots: 10_000,
  hunksPerGroup: 10_000,
} as const;

type DiffText = Pick<EditRecord, "before" | "after" | "hunks">;
export interface MemoryOwnershipInput {
  tabs: Record<string, OpenTab>;
  tabIds: readonly string[];
  diffRecords: Record<string, DiffText>;
  diffRecordIds: readonly string[];
}

export interface MemoryOwnershipRuntimeCounts {
  sharedListeners: number;
  handlerRegistrations: number;
  pendingResponseWaits: number;
  pendingMutationSessions: number;
}

function diffTextCounts() {
  return { records: 0, beforeAfterChars: 0, hunks: 0, hunkChars: 0, truncated: false };
}

function addDiffText(counts: ReturnType<typeof diffTextCounts>, record: DiffText) {
  counts.records += 1;
  counts.beforeAfterChars += record.before.length + record.after.length;
  const hunks = record.hunks ?? [];
  for (let index = 0; index < hunks.length; index += 1) {
    if (counts.hunks === MEMORY_OWNERSHIP_SCAN_LIMITS.hunksPerGroup) {
      counts.truncated = true;
      break;
    }
    const hunk = hunks[index];
    counts.hunks += 1;
    counts.hunkChars += hunk.oldText.length + hunk.newText.length;
  }
}

/** Synchronous length-only slot counts, not bytes, distinct strings or a heap census. */
export function projectMemoryOwnership(
  input: MemoryOwnershipInput,
  runtime: MemoryOwnershipRuntimeCounts,
) {
  const editor = { tabs: 0, contentChars: 0, savedContentChars: 0, truncated: false };
  const agentDiff = { tabs: 0, ...diffTextCounts() };
  const indexedDiff = diffTextCounts();
  // Read existing owner indexes; even key enumeration could allocate a large temporary list.
  for (let index = 0; index < input.tabIds.length; index += 1) {
    if (index === MEMORY_OWNERSHIP_SCAN_LIMITS.tabs) {
      editor.truncated = true;
      agentDiff.truncated = true;
      break;
    }
    const id = input.tabIds[index];
    if (!Object.prototype.hasOwnProperty.call(input.tabs, id)) continue;
    const tab = input.tabs[id];
    editor.tabs += 1;
    editor.contentChars += tab.content.length;
    editor.savedContentChars += tab.savedContent.length;
    if (tab.kind !== "agent-diff") continue;
    agentDiff.tabs += 1;
    for (let index = 0; index < tab.agentDiffEdits.length; index += 1) {
      if (agentDiff.records === MEMORY_OWNERSHIP_SCAN_LIMITS.agentDiffSnapshots) {
        agentDiff.truncated = true;
        break;
      }
      addDiffText(agentDiff, tab.agentDiffEdits[index]);
    }
  }
  for (let index = 0; index < input.diffRecordIds.length; index += 1) {
    if (index === MEMORY_OWNERSHIP_SCAN_LIMITS.indexedDiffRecords) {
      indexedDiff.truncated = true;
      break;
    }
    const id = input.diffRecordIds[index];
    if (Object.prototype.hasOwnProperty.call(input.diffRecords, id)) {
      addDiffText(indexedDiff, input.diffRecords[id]);
    }
  }
  return {
    editor,
    agentDiff,
    indexedDiff,
    rpc: {
      sharedListeners: runtime.sharedListeners,
      handlerRegistrations: runtime.handlerRegistrations,
      pendingResponseWaits: runtime.pendingResponseWaits,
      pendingMutationSessions: runtime.pendingMutationSessions,
    },
  };
}

export type MemoryOwnershipStats = ReturnType<typeof projectMemoryOwnership>;

function copyDiffCounts(counts: ReturnType<typeof diffTextCounts>) {
  return {
    records: counts.records,
    beforeAfterChars: counts.beforeAfterChars,
    hunks: counts.hunks,
    hunkChars: counts.hunkChars,
    truncated: counts.truncated,
  };
}

/** Closed export projection: extra caller fields cannot disclose buffers or identities. */
export function memoryOwnershipForExport(stats: MemoryOwnershipStats | null | undefined) {
  if (!stats) return null;
  const result = {
    editor: {
      tabs: stats.editor.tabs,
      contentChars: stats.editor.contentChars,
      savedContentChars: stats.editor.savedContentChars,
      truncated: stats.editor.truncated,
    },
    agentDiff: { tabs: stats.agentDiff.tabs, ...copyDiffCounts(stats.agentDiff) },
    indexedDiff: copyDiffCounts(stats.indexedDiff),
    rpc: {
      sharedListeners: stats.rpc.sharedListeners,
      handlerRegistrations: stats.rpc.handlerRegistrations,
      pendingResponseWaits: stats.rpc.pendingResponseWaits,
      pendingMutationSessions: stats.rpc.pendingMutationSessions,
    },
  };
  // These rows are a small fixed-key object, never the original buffers/maps.
  return Object.values(result).every((row) =>
    Object.entries(row).every(([key, value]) =>
      key === "truncated"
        ? typeof value === "boolean"
        : Number.isSafeInteger(value) && Number(value) >= 0,
    ),
  )
    ? result
    : null;
}
