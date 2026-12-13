import { useEffect, useRef } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { scanCurrentWorkspace } from "../services/workspace";
import {
  createRemoteCiRepair,
  type RemoteCiRepairHandler,
  type RemoteCiRepairResult,
} from "../services/remoteCiRepair";
import type { ProtectedRepairRun } from "../shared/monitoring";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import {
  backgroundTaskJobActions,
  selectBackgroundTaskJobs,
} from "../features/kanban/state/backgroundTaskJobsSlice";

function repairJobId(root: string, run: ProtectedRepairRun) {
  return JSON.stringify(["repair", root, run.repositoryId, run.runId, run.attempt]);
}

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

  async function startPublishedRepair(
    result: RemoteCiRepairResult,
    root: string,
    jobId: string,
    sessionOverrides?: PiSessionOverrides,
  ): Promise<RemoteCiRepairResult> {
    try {
      const fresh = await scanCurrentWorkspace(result.taskPath ? [result.taskPath] : undefined);
      if (
        !mounted.current ||
        fresh.root !== root ||
        store.getState().workspace.summary?.root !== root
      ) {
        return {
          ...result,
          start: {
            state: "refused",
            message:
              "Created task retained; workspace or editor changed before normal Start. Inspect Kanban.",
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
          backgroundRepairJobId: jobId,
          navigation: { stayInKanban: true },
          ...(sessionOverrides ? { sessionOverrides } : {}),
        }),
      ).unwrap();
      return { ...result, start: { state: "confirmed" } };
    } catch (cause) {
      return {
        ...result,
        start: {
          state: "uncertain",
          message: `Created task retained. Normal Start did not confirm: ${String(cause)} Inspect its exact scheduler/session; never blindly retry.`,
        },
      };
    }
  }

  const onRepair: RemoteCiRepairHandler = async (epicPath, run, selection, sessionOverrides) => {
    const root = store.getState().workspace.summary?.root;
    if (!root) return;
    const fail = (message: string) =>
      dispatch(
        backgroundTaskJobActions.repairFailed({
          workspaceRoot: root,
          title: "Could not start CI repair",
          message,
        }),
      );
    if (!epicPath.startsWith(`${root}/epics/`)) {
      fail("Repair workspace changed. No task was created.");
      return;
    }
    const jobId = repairJobId(root, run);
    if (store.getState().backgroundTaskJobs.jobs.some(({ id }) => id === jobId)) return;

    dispatch(
      backgroundTaskJobActions.added({
        id: jobId,
        workspaceRoot: root,
        kind: "repair",
        label: `Creating CI repair · ${run.repository}`,
        startedAt: performance.now(),
      }),
    );
    try {
      const created = await createRemoteCiRepair(epicPath, selection, "create-and-start");
      const result =
        created.start.state === "authorized"
          ? await startPublishedRepair(created, root, jobId, sessionOverrides)
          : created;
      if (result.retryable) {
        const firstLine = Array.from(result.start.message?.split(/\r?\n/, 1)[0].trim() ?? "");
        const reason =
          firstLine.length > 200 ? `${firstLine.slice(0, 199).join("")}…` : firstLine.join("");
        const nextStep =
          "No repair task was created. Click Repair again once the cause is resolved.";
        fail(reason ? `${nextStep}\n\nReason: ${reason}` : nextStep);
      } else if (result.start.state !== "confirmed") {
        fail(
          `${result.taskId ?? `Request ${result.key}`} · ${result.publication.state} · ${result.start.state}: ${result.start.message ?? result.nextAction}`,
        );
      }
    } catch (cause) {
      fail(String(cause));
    } finally {
      dispatch(backgroundTaskJobActions.removed(jobId));
    }
  };

  return {
    onRepair,
    isRepairRunning: (run: ProtectedRepairRun) =>
      jobs.some((job) => job.id === repairJobId(job.workspaceRoot, run)),
  };
}
