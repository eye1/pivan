import { useEffect, useRef } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { useAppDispatch } from "../store/hooks";
import { scanCurrentWorkspace } from "../services/workspace";
import { createRemoteCiRepair, type RemoteCiRepairHandler } from "../services/remoteCiRepair";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";

/** Explicit monitor gesture composes with the existing normal Start owner, never a snapshot. */
export function useRemoteCiRepair(): RemoteCiRepairHandler {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return async (epicPath, selection, action, isCurrent = () => true, sessionOverrides) => {
    const root = store.getState().workspace.summary?.root;
    if (!root || !epicPath.startsWith(`${root}/epics/`))
      throw new Error("Repair workspace changed.");
    const result = await createRemoteCiRepair(epicPath, selection, action);
    if (result.start.state !== "authorized") return result;
    try {
      const fresh = await scanCurrentWorkspace();
      if (
        !mounted.current ||
        !isCurrent() ||
        fresh.root !== root ||
        store.getState().workspace.summary?.root !== root
      ) {
        return {
          ...result,
          start: {
            state: "refused",
            message:
              "Created task retained; workspace/view changed before normal Start. Inspect Kanban.",
          },
        };
      }
      const repair = fresh.epics
        .flatMap((epic) => epic.tasks)
        .find((task) => task.path === result.taskPath);
      if (!repair)
        throw new Error(
          "Published task is not visible; inspect its retained publication identity.",
        );
      await dispatch(
        startKanbanSchedulerDispatcher({
          task: repair,
          hitlGates: repair.kanban?.hitlGates ?? undefined,
          repairStartKey: result.key,
          navigation: { stayInKanban: true },
          ...(sessionOverrides ? { sessionOverrides } : {}),
        }),
      ).unwrap();
      return {
        ...result,
        start: {
          state: "confirmed",
          message: "Normal Start confirmed. Open this repair task's linked AI Session.",
        },
      };
    } catch (cause) {
      return {
        ...result,
        start: {
          state: "uncertain",
          message: `Created task retained. Normal Start did not confirm: ${String(cause)} Inspect its exact scheduler/session; never blindly retry.`,
        },
      };
    }
  };
}
