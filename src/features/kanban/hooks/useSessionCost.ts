import { useEffect, useState } from "react";
import { onPiRpcDone } from "../../../services/piRpcEvents";
import { readDailySessionCost, subscribeSessionCost } from "../../../services/sessionCost";
import type { SessionCostSnapshot } from "../../../shared/sessionCost";

export type SessionCostState = {
  snapshot: SessionCostSnapshot | null;
  failure: string | null;
};

function newest(
  current: SessionCostSnapshot | null,
  next: SessionCostSnapshot,
): SessionCostSnapshot {
  if (!current) return next;
  if (current.revision >= next.revision) return current;
  const sameDays = JSON.stringify(current.days) === JSON.stringify(next.days);
  return sameDays ? { ...next, days: current.days } : next;
}

export function useSessionCost(workspaceRoot: string | null): SessionCostState {
  const [result, setResult] = useState<SessionCostState & { root: string | null }>({
    root: null,
    snapshot: null,
    failure: null,
  });
  useEffect(() => {
    if (!workspaceRoot) return undefined;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const accept = (next: SessionCostSnapshot | undefined) => {
      if (disposed || !next) return;
      setResult((current) => ({
        root: workspaceRoot,
        snapshot: newest(current.root === workspaceRoot ? current.snapshot : null, next),
        failure: null,
      }));
    };
    const fail = (error: unknown) => {
      if (disposed) return;
      setResult((current) => ({
        root: workspaceRoot,
        snapshot: current.root === workspaceRoot ? current.snapshot : null,
        failure: error instanceof Error ? error.message : String(error),
      }));
    };
    const refresh = () => {
      if (!disposed) void readDailySessionCost().then(accept, fail);
    };
    const schedule = () => {
      if (disposed || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        refresh();
      }, 200);
    };
    const subscriptions = [subscribeSessionCost(accept), onPiRpcDone(schedule)];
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
  }, [workspaceRoot]);
  return result.root === workspaceRoot ? result : { snapshot: null, failure: null };
}
