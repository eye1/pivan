import { useEffect, useRef } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { scanCurrentWorkspace } from "../services/workspace";
import { createRemoteCiRepair, type RemoteCiRepairHandler } from "../services/remoteCiRepair";
import type { ProtectedRepairRun } from "../shared/monitoring";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import {
  backgroundTaskJobActions,
  selectBackgroundTaskJobs,
} from "../features/kanban/state/backgroundTaskJobsSlice";
import {
  launchRemoteCiRepair,
  repairJobId,
} from "../features/monitoring/application/remoteCiRepairLaunch";

export function useRemoteCiRepair() {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const jobs = useAppSelector(selectBackgroundTaskJobs);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onRepair: RemoteCiRepairHandler = (epicPath, run, selection, overrides) =>
    launchRemoteCiRepair(
      {
        currentRoot: () => store.getState().workspace.summary?.root,
        isMounted: () => mounted.current,
        createRepair: (epicPath, selection) =>
          createRemoteCiRepair(epicPath, selection, "create-and-start"),
        rescan: (freshTaskPaths) => scanCurrentWorkspace(freshTaskPaths),
        startTask: (task, key, jobId, sessionOverrides?: PiSessionOverrides) =>
          dispatch(
            startKanbanSchedulerDispatcher({
              task,
              hitlGates: task.kanban?.hitlGates ?? undefined,
              repairStartKey: key,
              backgroundRepairJobId: jobId,
              navigation: { stayInKanban: true },
              ...(sessionOverrides ? { sessionOverrides } : {}),
            }),
          ).unwrap(),
        hasJob: (id) => store.getState().backgroundTaskJobs.jobs.some((job) => job.id === id),
        addJob: (id, workspaceRoot, label) =>
          dispatch(
            backgroundTaskJobActions.added({
              id,
              workspaceRoot,
              kind: "repair",
              label,
              startedAt: performance.now(),
            }),
          ),
        removeJob: (id) => dispatch(backgroundTaskJobActions.removed(id)),
        reportFailure: (workspaceRoot, message) =>
          dispatch(
            backgroundTaskJobActions.repairFailed({
              workspaceRoot,
              title: "Could not start CI repair",
              message,
            }),
          ),
      },
      epicPath,
      run,
      selection,
      overrides,
    );

  return {
    onRepair,
    isRepairRunning: (run: ProtectedRepairRun) =>
      jobs.some((job) => job.id === repairJobId(job.workspaceRoot, run)),
  };
}
