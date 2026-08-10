import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

export interface ActivityFeedRenderPlan {
  latestUserInputIdx: number;
  pairedResultIndexByToolUseIndex: Map<number, number>;
  pairedResultIndexes: Set<number>;
  hiddenStreamingToolIndexes: Set<number>;
}

export function buildActivityFeedRenderPlan(
  activityLog: PiRpcActivityEntry[],
): ActivityFeedRenderPlan {
  const pairedResultIndexByToolUseIndex = new Map<number, number>();
  const pairedResultIndexes = new Set<number>();
  const pendingToolUseIndexesById = new Map<string, number[]>();
  let latestUserInputIdx = -1;

  for (let i = 0; i < activityLog.length; i += 1) {
    const entry = activityLog[i];
    if (entry.type === "user-input") {
      latestUserInputIdx = i;
      continue;
    }
    if (entry.type === "tool-use") {
      const pending = pendingToolUseIndexesById.get(entry.id) ?? [];
      pending.push(i);
      pendingToolUseIndexesById.set(entry.id, pending);
      continue;
    }
    if (entry.type === "tool-result") {
      const pending = pendingToolUseIndexesById.get(entry.toolUseId);
      const toolUseIndex = pending?.shift();
      if (toolUseIndex !== undefined) {
        pairedResultIndexByToolUseIndex.set(toolUseIndex, i);
        pairedResultIndexes.add(i);
      }
      if (pending && pending.length === 0) {
        pendingToolUseIndexesById.delete(entry.toolUseId);
      }
    }
  }

  const laterResolvedToolIds = new Set<string>();
  const hiddenStreamingToolIndexes = new Set<number>();
  for (let i = activityLog.length - 1; i >= 0; i -= 1) {
    const entry = activityLog[i];
    if (entry.type === "tool-call-streaming") {
      if (laterResolvedToolIds.has(entry.id)) {
        hiddenStreamingToolIndexes.add(i);
      }
      continue;
    }
    if (entry.type === "tool-output-streaming") {
      if (laterResolvedToolIds.has(entry.toolUseId)) {
        hiddenStreamingToolIndexes.add(i);
      }
      continue;
    }
    if (entry.type === "tool-use") {
      laterResolvedToolIds.add(entry.id);
      continue;
    }
    if (entry.type === "tool-result") {
      laterResolvedToolIds.add(entry.toolUseId);
    }
  }

  return {
    latestUserInputIdx,
    pairedResultIndexByToolUseIndex,
    pairedResultIndexes,
    hiddenStreamingToolIndexes,
  };
}
