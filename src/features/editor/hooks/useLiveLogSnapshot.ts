import { useEffect, useState } from "react";
import type { LiveLogSnapshot } from "../../../shared/liveLogs";
import { readWorkspaceLogTail } from "../../../services/workspace";
export const LOG_REFRESH_MS = 1000;

/** One bounded in-flight read, with identity scoped to this effect lifetime. */
export function useLiveLogSnapshot(workspace: string, path: string, enabled: boolean) {
  const [observation, setObservation] = useState<{
    workspace: string;
    path: string;
    snapshot: LiveLogSnapshot & { reset: boolean };
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      if (disposed) return;
      try {
        const result = await readWorkspaceLogTail(workspace, path);
        if (!disposed)
          setObservation((previous) => ({
            workspace,
            path,
            snapshot: {
              ...result,
              reset: Boolean(
                previous &&
                previous.workspace === workspace &&
                previous.path === path &&
                previous.snapshot.status === "live" &&
                result.status === "live" &&
                (previous.snapshot.version !== result.version ||
                  result.size < previous.snapshot.size),
              ),
            },
          }));
      } catch {
        if (!disposed)
          setObservation({
            workspace,
            path,
            snapshot: {
              status: "unavailable",
              path,
              text: "",
              omitted: false,
              size: 0,
              offset: 0,
              version: "",
              reset: false,
            },
          });
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), LOG_REFRESH_MS);
      }
    }
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [workspace, path, enabled]);
  return enabled && observation?.workspace === workspace && observation.path === path
    ? observation.snapshot
    : null;
}
