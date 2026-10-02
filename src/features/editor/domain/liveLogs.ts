import type { LiveLogTab } from "../../../shared/editorTabs";
import { eligibleLiveLogPath } from "../../../shared/liveLogs";
export function liveLogTab(workspaceRoot: string, requested: string): LiveLogTab | null {
  const path = eligibleLiveLogPath(workspaceRoot, requested);
  if (!path) return null;
  return {
    kind: "live-log",
    workspaceRoot,
    id: `live-log:${workspaceRoot}:${path}`,
    path,
    name: `${path.split("/").pop()} (live log)`,
    content: "",
    savedContent: "",
    isDirty: false,
    language: "plaintext",
    isMarkdown: false,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
  };
}
export const MAX_LOG_TAIL_LINES = 1000;
export function retainedLogText(text: string): {
  text: string;
  omitted: boolean;
  droppedBytes: number;
} {
  const lines = text.split("\n");
  const retained = lines.slice(-MAX_LOG_TAIL_LINES).join("\n");
  return {
    text: retained,
    omitted: lines.length > MAX_LOG_TAIL_LINES,
    droppedBytes: new TextEncoder().encode(text.slice(0, text.length - retained.length)).length,
  };
}
