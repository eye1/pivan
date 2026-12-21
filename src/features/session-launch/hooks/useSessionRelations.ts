import { useEffect, useRef, useState } from "react";
import { tracePerformance } from "../../../lib/performanceTrace";
import {
  listenForSessionRelationsChange,
  readSessionRelations,
} from "../../../services/sessionRelations";
import type { PiRpcSessionRelations } from "../../../types/piRpc";

export function useSessionRelations(workspaceRoot: string | null, openIds: readonly string[]) {
  const invalidate = useRef<(() => void) | null>(null);
  const [snapshot, setSnapshot] = useState<{
    root: string;
    relations: PiRpcSessionRelations | null;
  }>();
  const tabSet = JSON.stringify([...openIds].sort());
  const enabled = openIds.length > 0;

  useEffect(() => {
    if (!workspaceRoot || !enabled) return;
    let disposed = false;
    let ready = false;
    let version = 0;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unlisten: (() => void) | undefined;

    const schedule = () => {
      if (disposed || !ready || reading || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void read();
      }, 0);
    };
    const refresh = () => {
      version += 1;
      schedule();
    };
    const read = async () => {
      const started = version;
      reading = true;
      try {
        const relations = await readSessionRelations();
        if (!disposed && started === version) setSnapshot({ root: workspaceRoot, relations });
      } catch (error) {
        if (!disposed && started === version) {
          tracePerformance("sessionRelationsReadFailed", { error: String(error) });
          setSnapshot({ root: workspaceRoot, relations: null });
        }
      } finally {
        reading = false;
        if (started !== version) schedule();
      }
    };
    const attach = async () => {
      try {
        const cleanup = await listenForSessionRelationsChange(refresh);
        if (disposed) cleanup();
        else unlisten = cleanup;
      } catch (error) {
        if (!disposed) tracePerformance("sessionRelationsListenFailed", { error: String(error) });
      } finally {
        ready = true;
        refresh();
      }
    };
    invalidate.current = refresh;
    void attach();
    return () => {
      disposed = true;
      invalidate.current = null;
      clearTimeout(timer);
      unlisten?.();
    };
  }, [enabled, workspaceRoot]);

  useEffect(() => {
    invalidate.current?.();
  }, [tabSet]);

  return enabled && snapshot?.root === workspaceRoot ? (snapshot?.relations ?? null) : null;
}
