import { useEffect, useState } from "react";
import {
  listenRemoteCiDecisionsChanged,
  readRemoteCiDecisions,
} from "../../../services/remoteCiDecisions";
import type { RemoteCiMonitorSnapshot, RemoteCiRunDecision } from "../../../shared/monitoring";

const NONE: RemoteCiRunDecision[] = [];

/** "No repair needed" reasons, read after each check and as soon as one is recorded. */
export function useRemoteCiDecisions(
  snapshot: RemoteCiMonitorSnapshot | null,
): RemoteCiRunDecision[] {
  const root = snapshot?.workspaceRoot;
  const checkedAt = snapshot?.checkedAt;
  const [read, setRead] = useState<{ root: string; decisions: RemoteCiRunDecision[] } | null>(null);
  useEffect(() => {
    if (!root) return;
    let current = true;
    let request = 0;
    const load = () => {
      const latest = ++request;
      readRemoteCiDecisions(root).then(
        (decisions) => {
          if (current && latest === request) setRead({ root, decisions: decisions ?? NONE });
        },
        (error) => console.warn("[remote-ci] Could not read repair decisions", error),
      );
    };
    const unlisten = listenRemoteCiDecisionsChanged(load).catch((error) => {
      console.warn("[remote-ci] Repair decisions update only with the next check", error);
    });
    load();
    return () => {
      current = false;
      void unlisten.then((stop) => stop?.());
    };
  }, [root, checkedAt]);
  return read && read.root === root ? read.decisions : NONE;
}
