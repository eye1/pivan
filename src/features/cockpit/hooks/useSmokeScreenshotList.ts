import { useEffect, useState } from "react";
import { listTaskScreenshots } from "../../../services/workspace";
import type { TaskScreenshot } from "../../../services/workspace";

const emptyFiles: TaskScreenshot[] = [];

// One transient metadata owner for the visible Cockpit, regardless of its selected tab.
export function useSmokeScreenshotList(workspaceRoot: string | null, taskPath: string | null) {
  const context = JSON.stringify([workspaceRoot, taskPath]);
  const [snapshot, setSnapshot] = useState<{
    context: string;
    files: TaskScreenshot[];
    error: string | null;
    known: boolean;
  }>({ context, files: emptyFiles, error: null, known: false });
  if (snapshot.context !== context)
    setSnapshot({ context, files: emptyFiles, error: null, known: false });

  useEffect(() => {
    if (!workspaceRoot || !taskPath) return;
    const root = workspaceRoot;
    const task = taskPath;
    let disposed = false;
    let busy = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visible = () => document.visibilityState !== "hidden";
    async function refresh() {
      if (busy || !visible()) return;
      busy = true;
      const startedGeneration = generation;
      try {
        const files = await listTaskScreenshots(root, task);
        if (!disposed && visible() && startedGeneration === generation)
          setSnapshot({ context, files: [...files], error: null, known: true });
      } catch (cause) {
        if (!disposed && visible() && startedGeneration === generation)
          setSnapshot({ context, files: [], error: String(cause), known: false });
      } finally {
        busy = false;
        if (!disposed && visible()) {
          // A hidden/return transition invalidates even a still-pending request.
          if (startedGeneration !== generation) void refresh();
          else timer = setTimeout(refresh, 2000);
        }
      }
    }
    function visibilityChanged() {
      if (timer) clearTimeout(timer);
      if (!visible()) {
        generation += 1;
        setSnapshot({ context, files: emptyFiles, error: null, known: false });
      } else void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [workspaceRoot, taskPath, context]);

  // Context filtering clears foreign facts in the render itself, before effects settle.
  // `known` is true only for a successful listing, so empty `files` can be told apart from
  // "not listed yet", a hidden document or a listing error.
  return snapshot.context === context
    ? { files: snapshot.files, error: snapshot.error, known: snapshot.known }
    : { files: emptyFiles, error: null, known: false };
}
