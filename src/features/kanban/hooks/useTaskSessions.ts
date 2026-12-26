import { useEffect, useState } from "react";
import { subscribeWorkspaceFileChanges } from "../../../services/fileWatcher";
import { readTaskSessions } from "../../../services/piRpc";
import { onPiRpcDone } from "../../../services/piRpcEvents";
import type { TaskSessionDetails } from "../../../shared/kanban";

export type TaskSessionsState =
  | { status: "loading" }
  | { status: "unavailable"; reason: string }
  | { status: "ready"; facts: TaskSessionDetails };

export function useTaskSessions(taskPath: string): TaskSessionsState {
  const [result, setResult] = useState<{ path: string; state: TaskSessionsState }>();
  useEffect(() => {
    let disposed = false;
    let reading = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = (state: TaskSessionsState) => {
      if (!disposed) setResult({ path: taskPath, state });
    };
    const refresh = async () => {
      if (disposed || reading) return;
      reading = true;
      pending = false;
      try {
        const facts = await readTaskSessions(taskPath);
        if (!facts) throw new Error("No session details returned.");
        if (!pending) publish({ status: "ready", facts });
      } catch (error) {
        if (!pending) {
          publish({
            status: "unavailable",
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        reading = false;
        if (pending) schedule();
      }
    };
    function schedule() {
      if (disposed) return;
      pending = true;
      if (reading || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 200);
    }
    const subscriptions = [
      subscribeWorkspaceFileChanges(({ path }) => {
        if (path === `${taskPath}/kanban.json` || path === `${taskPath}/trace.md`) schedule();
      }),
      onPiRpcDone(schedule),
    ];
    void Promise.allSettled(subscriptions).then(refresh);
    return () => {
      disposed = true;
      clearTimeout(timer);
      for (const subscription of subscriptions) {
        void subscription.then(
          (unlisten) => unlisten(),
          () => undefined,
        );
      }
    };
  }, [taskPath]);
  return result?.path === taskPath ? result.state : { status: "loading" };
}
