import type { OpenTab } from "../editorTabs";

export const MEMORY_OWNERSHIP_SCAN_LIMITS = {
  tabs: 512,
} as const;

export interface MemoryOwnershipInput {
  tabs: Record<string, OpenTab>;
  tabIds: readonly string[];
}

export interface MemoryOwnershipRuntimeCounts {
  sharedListeners: number;
  handlerRegistrations: number;
  pendingResponseWaits: number;
  pendingMutationSessions: number;
}

/** Synchronous length-only slot counts, not bytes, distinct strings or a heap census. */
export function projectMemoryOwnership(
  input: MemoryOwnershipInput,
  runtime: MemoryOwnershipRuntimeCounts,
) {
  const editor = { tabs: 0, contentChars: 0, savedContentChars: 0, truncated: false };
  // Read the existing owner index; even key enumeration could allocate a large temporary list.
  for (let index = 0; index < input.tabIds.length; index += 1) {
    if (index === MEMORY_OWNERSHIP_SCAN_LIMITS.tabs) {
      editor.truncated = true;
      break;
    }
    const id = input.tabIds[index];
    if (!Object.prototype.hasOwnProperty.call(input.tabs, id)) continue;
    const tab = input.tabs[id];
    editor.tabs += 1;
    editor.contentChars += tab.content.length;
    editor.savedContentChars += tab.savedContent.length;
  }
  return {
    editor,
    rpc: {
      sharedListeners: runtime.sharedListeners,
      handlerRegistrations: runtime.handlerRegistrations,
      pendingResponseWaits: runtime.pendingResponseWaits,
      pendingMutationSessions: runtime.pendingMutationSessions,
    },
  };
}

export type MemoryOwnershipStats = ReturnType<typeof projectMemoryOwnership>;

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
