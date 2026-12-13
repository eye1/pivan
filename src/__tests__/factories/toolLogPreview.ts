import { createTestStore } from "./store";
import { makeWorkspaceSummary } from "./workspace";
import { workspaceLoaded } from "../../features/workspace/state/workspaceSlice";
import type { LogTailSnapshot } from "../../shared/logTail";
export const snapshot = (
  text = "first\nlast",
  path = "/ws/scratch.noindex/E0005/T1185/log.txt",
): LogTailSnapshot => ({
  state: "ready",
  message: null,
  path,
  text,
  size: new TextEncoder().encode(text).length,
  start: 0,
  version: "device:inode",
  omittedPrefix: false,
});
export function previewStore() {
  const result = createTestStore();
  result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return result;
}
