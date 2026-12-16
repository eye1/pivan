import type { ProtectedRepairRun, RemoteCiRepairResult } from "../../../shared/monitoring";

type RepairLaunchPorts<Task, Overrides> = {
  currentRoot: () => string | undefined;
  isMounted: () => boolean;
  createRepair: (epicPath: string, selection: string) => Promise<RemoteCiRepairResult>;
  rescan: (freshTaskPaths?: string[]) => Promise<{ root: string; epics: { tasks: Task[] }[] }>;
  startTask: (task: Task, key: string, jobId: string, overrides?: Overrides) => Promise<unknown>;
  hasJob: (id: string) => boolean;
  addJob: (id: string, workspaceRoot: string, label: string) => void;
  removeJob: (id: string) => void;
  reportFailure: (workspaceRoot: string, message: string) => void;
};

export function repairJobId(root: string, run: ProtectedRepairRun) {
  return JSON.stringify(["repair", root, run.repositoryId, run.runId, run.attempt]);
}

function nonConfirmedMessage(result: RemoteCiRepairResult) {
  if (result.retryable) {
    const firstLine = Array.from(result.start.message?.split(/\r?\n/, 1)[0].trim() ?? "");
    const reason =
      firstLine.length > 200 ? `${firstLine.slice(0, 199).join("")}…` : firstLine.join("");
    const nextStep = "No repair task was created. Click Repair again once the cause is resolved.";
    return reason ? `${nextStep}\n\nReason: ${reason}` : nextStep;
  }
  if (result.start.state !== "confirmed") {
    return `${result.taskId ?? `Request ${result.key}`} · ${result.publication.state} · ${result.start.state}: ${result.start.message ?? result.nextAction}`;
  }
}

export async function launchRemoteCiRepair<Task extends { path: string }, Overrides>(
  ports: RepairLaunchPorts<Task, Overrides>,
  epicPath: string,
  run: ProtectedRepairRun,
  selection: string,
  overrides?: Overrides,
) {
  async function startPublishedRepair(
    result: RemoteCiRepairResult,
    root: string,
    jobId: string,
    overrides?: Overrides,
  ): Promise<RemoteCiRepairResult> {
    try {
      const fresh = await ports.rescan(result.taskPath ? [result.taskPath] : undefined);
      if (!ports.isMounted() || fresh.root !== root || ports.currentRoot() !== root) {
        return {
          ...result,
          start: {
            state: "refused",
            message:
              "Created task retained; workspace or editor changed before normal Start. Inspect Kanban.",
          },
        };
      }
      const task = fresh.epics
        .flatMap((epic) => epic.tasks)
        .find((task) => task.path === result.taskPath);
      if (!task)
        throw new Error(
          "Published task is not visible; inspect its retained publication identity.",
        );
      await ports.startTask(task, result.key, jobId, overrides);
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

  const root = ports.currentRoot();
  if (!root) return;
  if (!epicPath.startsWith(`${root}/epics/`)) {
    ports.reportFailure(root, "Repair workspace changed. No task was created.");
    return;
  }
  const jobId = repairJobId(root, run);
  if (ports.hasJob(jobId)) return;
  ports.addJob(jobId, root, `Creating CI repair · ${run.repository}`);
  try {
    const created = await ports.createRepair(epicPath, selection);
    const result =
      created.start.state === "authorized"
        ? await startPublishedRepair(created, root, jobId, overrides)
        : created;
    const message = nonConfirmedMessage(result);
    if (message !== undefined) ports.reportFailure(root, message);
  } catch (cause) {
    ports.reportFailure(root, String(cause));
  } finally {
    ports.removeJob(jobId);
  }
}
