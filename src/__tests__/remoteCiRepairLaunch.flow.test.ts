import { expect, it, vi } from "vitest";
import { launchRemoteCiRepair } from "../features/monitoring/application/remoteCiRepairLaunch";
import type { RemoteCiRepairResult } from "../shared/monitoring";
import { repairRun as run } from "./factories/remoteCiRepair";

const epic = "/ws/epics/E0005-source";
const task = { path: `${epic}/T0999-repair` };
const jobId = '["repair","/ws",9,42,2]';
const published: RemoteCiRepairResult = {
  key: "exact-key",
  taskPath: task.path,
  taskId: "T0999",
  publication: { state: "published" },
  start: { state: "authorized" },
  replayed: false,
  nextAction: "Inspect the retained identity.",
};

function setup() {
  const jobs = new Set<string>();
  const ports = {
    currentRoot: vi.fn<() => string | undefined>(() => "/ws"),
    isMounted: vi.fn(() => true),
    createRepair: vi.fn(async (_epic: string, _selection: string) => published),
    rescan: vi.fn(async (_paths?: string[]) => ({ root: "/ws", epics: [{ tasks: [task] }] })),
    startTask: vi.fn(
      async (_task: typeof task, _key: string, _job: string, _overrides?: string) => {},
    ),
    hasJob: (id: string) => jobs.has(id),
    addJob: vi.fn((id: string) => {
      jobs.add(id);
    }),
    removeJob: vi.fn((id: string) => {
      jobs.delete(id);
    }),
    reportFailure: vi.fn(),
  };
  return {
    ports,
    jobs,
    launch: (...args: [string, typeof run, string, string?]) =>
      launchRemoteCiRepair(ports, ...args),
  };
}

it("retains one exact repair job through publication and starts only the fresh task", async () => {
  const { launch, ports, jobs } = setup();
  let publish!: (value: RemoteCiRepairResult) => void;
  ports.createRepair.mockReturnValueOnce(
    new Promise((resolve) => {
      publish = resolve;
    }),
  );
  const completed = launch(epic, run, "selection", "worker choices");
  expect(ports.addJob).toHaveBeenCalledExactlyOnceWith(
    jobId,
    "/ws",
    "Creating CI repair · example/source",
  );
  expect(jobs.has(jobId)).toBe(true);
  await launch(`${epic}-other`, run, "other selection");
  expect(ports.createRepair).toHaveBeenCalledExactlyOnceWith(epic, "selection");
  expect(ports.startTask).not.toHaveBeenCalled();
  publish(published);
  await completed;
  expect(ports.rescan).toHaveBeenCalledExactlyOnceWith([task.path]);
  expect(ports.startTask).toHaveBeenCalledExactlyOnceWith(
    task,
    published.key,
    jobId,
    "worker choices",
  );
  expect(ports.reportFailure).not.toHaveBeenCalled();
  expect(jobs.size).toBe(0);
});

it("ignores a missing root and refuses a foreign epic even before the duplicate check", async () => {
  const { launch, ports, jobs } = setup();
  ports.currentRoot.mockReturnValueOnce(undefined);
  await launch(epic, run, "selection");
  expect(ports.reportFailure).not.toHaveBeenCalled();
  jobs.add(jobId);
  await launch("/other/epics/E0005-source", run, "selection");
  expect(ports.reportFailure).toHaveBeenCalledExactlyOnceWith(
    "/ws",
    "Repair workspace changed. No task was created.",
  );
  expect(ports.addJob).not.toHaveBeenCalled();
  expect(ports.createRepair).not.toHaveBeenCalled();
});

it.each(["unmount", "selected root changed", "rescan root changed"])(
  "refuses Start if %s during rescan",
  async (reason) => {
    const { launch, ports, jobs } = setup();
    ports.rescan.mockImplementationOnce(async () => {
      if (reason === "unmount") ports.isMounted.mockReturnValue(false);
      if (reason === "selected root changed") ports.currentRoot.mockReturnValue("/other");
      return {
        root: reason === "rescan root changed" ? "/other" : "/ws",
        epics: [{ tasks: [task] }],
      };
    });
    await launch(epic, run, "selection");
    expect(ports.startTask).not.toHaveBeenCalled();
    expect(ports.reportFailure).toHaveBeenCalledExactlyOnceWith(
      "/ws",
      "T0999 · published · refused: Created task retained; workspace or editor changed before normal Start. Inspect Kanban.",
    );
    expect(jobs.size).toBe(0);
  },
);

it.each(["pending", "uncertain"] as const)(
  "keeps the exact %s publication without a Start",
  async (state) => {
    const { launch, ports, jobs } = setup();
    ports.createRepair.mockResolvedValueOnce({
      ...published,
      taskId: null,
      taskPath: null,
      publication: { state },
      start: { state: "not-requested" },
    });
    await launch(epic, run, "selection");
    expect(ports.reportFailure).toHaveBeenCalledExactlyOnceWith(
      "/ws",
      `Request exact-key · ${state} · not-requested: ${published.nextAction}`,
    );
    expect(ports.rescan).not.toHaveBeenCalled();
    expect(ports.startTask).not.toHaveBeenCalled();
    expect(jobs.size).toBe(0);
  },
);

it.each([
  ["missing task", "Published task is not visible; inspect its retained publication identity."],
  ["dispatcher refusal", "native admission refused"],
  ["rescan error", "workspace unavailable"],
])("marks %s uncertain without another attempt", async (reason, error) => {
  const { launch, ports, jobs } = setup();
  if (reason === "missing task") ports.rescan.mockResolvedValueOnce({ root: "/ws", epics: [] });
  if (reason === "dispatcher refusal") ports.startTask.mockRejectedValueOnce(new Error(error));
  if (reason === "rescan error") ports.rescan.mockRejectedValueOnce(new Error(error));
  await launch(epic, run, "selection");
  expect(ports.reportFailure).toHaveBeenCalledExactlyOnceWith(
    "/ws",
    `T0999 · published · uncertain: Created task retained. Normal Start did not confirm: Error: ${error} Inspect its exact scheduler/session; never blindly retry.`,
  );
  expect(ports.startTask).toHaveBeenCalledTimes(reason === "dispatcher refusal" ? 1 : 0);
  expect(ports.createRepair).toHaveBeenCalledTimes(1);
  expect(jobs.size).toBe(0);
});

it("preserves native refusal and publication error without Start or leaked jobs", async () => {
  const { launch, ports, jobs } = setup();
  ports.createRepair.mockResolvedValueOnce({
    ...published,
    start: { state: "refused", message: "Current attempt 3 is running; task retained." },
  });
  await launch(epic, run, "selection");
  expect(ports.reportFailure).toHaveBeenNthCalledWith(
    1,
    "/ws",
    "T0999 · published · refused: Current attempt 3 is running; task retained.",
  );
  expect(jobs.size).toBe(0);
  ports.createRepair.mockRejectedValueOnce(new Error("Publication unavailable"));
  await launch(epic, run, "selection");
  expect(ports.reportFailure).toHaveBeenNthCalledWith(2, "/ws", "Error: Publication unavailable");
  expect(ports.rescan).not.toHaveBeenCalled();
  expect(jobs.size).toBe(0);
});

it("reports a bounded retryable reason and allows the next explicit gesture to Start", async () => {
  const { launch, ports, jobs } = setup();
  ports.createRepair.mockResolvedValueOnce({
    ...published,
    taskId: null,
    taskPath: null,
    publication: { state: "uncertain" },
    start: { state: "refused", message: `Git index is locked ${"x".repeat(220)}\nMore detail` },
    retryable: true,
  });
  await launch(epic, run, "selection");
  expect(ports.reportFailure).toHaveBeenCalledExactlyOnceWith(
    "/ws",
    `No repair task was created. Click Repair again once the cause is resolved.\n\nReason: Git index is locked ${"x".repeat(179)}…`,
  );
  expect(ports.startTask).not.toHaveBeenCalled();
  expect(jobs.size).toBe(0);
  await launch(epic, run, "selection");
  expect(ports.createRepair).toHaveBeenCalledTimes(2);
  expect(ports.startTask).toHaveBeenCalledTimes(1);
  expect(ports.reportFailure).toHaveBeenCalledTimes(1);
  expect(jobs.size).toBe(0);
});
