import { describe, expect, it, vi } from "vitest";
import {
  restoreOpenSessionsOnLaunch,
  type OpenSessionRestoreLifetime,
} from "../features/session-launch/application/openSessionRestore";
import type {
  RememberedSession,
  SessionRestoreTabFact,
} from "../features/session-launch/domain/sessionRestore";

const root = "/workspace";
const enabled = { workspaceRoot: root, enabled: true };
const entry = (label: string, extra: Partial<RememberedSession> = {}): RememberedSession => ({
  sessionId: `saved-${label}`,
  path: `/history/${label}.jsonl`,
  kind: "ordinary",
  label,
  status: "idle",
  ...extra,
});

function setup(entries: RememberedSession[] = [], backendId = "previous") {
  const lifetime: OpenSessionRestoreLifetime = {
    initialization: null,
    coldRestoreSpent: false,
    tracker: null,
  };
  const tracker = { update: vi.fn(), markObserved: vi.fn(), flush: vi.fn(), dispose: vi.fn() };
  const record = { version: 1 as const, workspaceRoot: root, backendId, entries };
  type Ports = Parameters<typeof restoreOpenSessionsOnLaunch>[2];
  const ports = {
    selection: vi.fn<Ports["selection"]>(() => enabled),
    readNativeId: vi.fn(async () => "current"),
    load: vi.fn<Ports["load"]>(() => ({ state: "ready", record, dropped: 0 })),
    save: vi.fn(),
    clear: vi.fn(),
    createTracker: vi.fn(() => tracker),
    facts: vi.fn<Ports["facts"]>(() => []),
    schedule: vi.fn<Ports["schedule"]>(),
    resolveHistory: vi.fn<Ports["resolveHistory"]>(async (path) => path),
    isOpen: vi.fn<Ports["isOpen"]>(() => false),
    openHistory: vi.fn<Ports["openHistory"]>(() => "opened"),
    openTask: vi.fn<Ports["openTask"]>(async () => ({ action: "resumed" })),
    trace: vi.fn(),
    settled: vi.fn(),
    warn: vi.fn(),
  };
  return {
    lifetime,
    tracker,
    record,
    ports,
    run: (selection = enabled) => restoreOpenSessionsOnLaunch(selection, lifetime, ports),
  };
}

const task = (label: string, status: RememberedSession["status"]) =>
  entry(label, { kind: "task", taskPath: `/workspace/${label}`, runId: label, status });

type CallOrder = { mock: { invocationCallOrder: number[] } };
function before(first: CallOrder, second: CallOrder) {
  expect(first.mock.invocationCallOrder[0]).toBeLessThan(second.mock.invocationCallOrder[0]);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("restoring remembered sessions on app launch", () => {
  it("claims before replacing the tracker, then resumes exact histories and eligible task routes before tracing and flushing", async () => {
    const ordinary = entry("idle");
    const epic = entry("epic", { kind: "epic", status: "running" });
    const creator = entry("creator", { kind: "creator" });
    const runningTask = task("active", "running");
    const idleTask = task("idle-task", "idle");
    const { lifetime, ports, tracker, record, run } = setup([
      ordinary,
      epic,
      creator,
      runningTask,
      idleTask,
    ]);
    const prior = { ...tracker, dispose: vi.fn() };
    lifetime.tracker = prior;
    tracker.update.mockImplementation(() => expect(lifetime.tracker).toBe(tracker));
    await run();
    await run();
    expect(ports.readNativeId).toHaveBeenCalledTimes(1);
    expect(ports.save).toHaveBeenCalledExactlyOnceWith({ ...record, backendId: "current" });
    expect(ports.openHistory.mock.calls).toEqual(
      [ordinary, epic, creator].map(({ label, path }) => [
        { id: label, path, label, timestamp: "" },
        label === "epic",
      ]),
    );
    expect(ports.openTask.mock.calls).toEqual([
      [runningTask, true],
      [idleTask, false],
    ]);
    expect(ports.trace).toHaveBeenCalledTimes(5);
    expect(tracker.markObserved).toHaveBeenCalledExactlyOnceWith([]);
    expect(ports.warn).not.toHaveBeenCalled();
    expect(ports.schedule).not.toHaveBeenCalled();
    const sequence = [
      ports.readNativeId,
      ports.load,
      ports.save,
      prior.dispose,
      ports.createTracker,
      tracker.update,
      ports.isOpen,
      ports.resolveHistory,
      ports.openHistory,
      ports.trace,
      tracker.markObserved,
      tracker.flush,
    ];
    sequence.slice(1).forEach((next, index) => before(sequence[index], next));
  });

  it("starts four history checks at once, not the fifth until a slot opens", async () => {
    const { ports, run } = setup(Array.from({ length: 5 }, (_, i) => entry(String(i))));
    const gate = deferred<void>();
    ports.resolveHistory.mockImplementation(async (path) => {
      await gate.promise;
      return path;
    });
    const pending = run();
    await Promise.resolve();
    expect(ports.resolveHistory).toHaveBeenCalledTimes(4);
    gate.resolve();
    await pending;
    expect(ports.resolveHistory).toHaveBeenCalledTimes(5);
  });

  it("traces all skips in record order, marks them observed and names only the first three actionable skips", async () => {
    const already = entry("already");
    const missing = entry("missing");
    const duplicate = entry("duplicate", { path: missing.path });
    const refused = task("refused", "idle");
    const blocked = entry("blocked");
    const thrown = entry("thrown");
    const race = entry("race");
    const { tracker, ports, run } = setup([
      already,
      missing,
      duplicate,
      refused,
      blocked,
      thrown,
      race,
      entry("ok"),
    ]);
    let raceChecks = 0;
    ports.isOpen.mockImplementation(
      (path) => path === already.path || (path === race.path && ++raceChecks === 2),
    );
    ports.resolveHistory.mockImplementation(async (path) => {
      if (path === thrown.path) throw new Error("resolver failed");
      return path === missing.path ? null : path;
    });
    ports.openTask.mockResolvedValue({
      action: "skip",
      reason: "Task is finalized, cancelled, or already live",
    });
    ports.openHistory.mockImplementation(({ path }) => (path === blocked.path ? null : "opened"));
    await run();
    expect(ports.trace.mock.calls.map(([outcome]) => outcome.reason ?? outcome.status)).toEqual([
      "already open",
      "session file not found",
      "listed twice",
      "Task is finalized, cancelled, or already live",
      "no workspace is open",
      "resolver failed",
      "already open",
      "restored",
    ]);
    expect(tracker.markObserved).toHaveBeenCalledExactlyOnceWith(
      [already, missing, duplicate, refused, blocked, thrown, race].map(({ path }) => path),
    );
    before(tracker.flush, ports.warn);
    expect(ports.warn).toHaveBeenCalledExactlyOnceWith(
      "Restored 1 AI session. Skipped 5: missing (session file not found); duplicate (listed twice); refused (Task is finalized, cancelled, or already live) and 2 more.",
    );
  });

  it("does not warn when the only skip is already open", async () => {
    const saved = entry("already");
    const { ports, tracker, run } = setup([saved]);
    ports.isOpen.mockReturnValue(true);
    await run();
    expect(ports.resolveHistory).not.toHaveBeenCalled();
    expect(tracker.markObserved).toHaveBeenCalledExactlyOnceWith([saved.path]);
    expect(ports.warn).not.toHaveBeenCalled();
  });

  it("fails closed and warns before claiming an unsupported record", async () => {
    const { ports, run } = setup();
    ports.load.mockReturnValue({ state: "unsupported", reason: "incompatible version" });
    await run();
    expect(ports.warn).toHaveBeenCalledExactlyOnceWith(
      "Open AI sessions were not restored: incompatible version.",
    );
    before(ports.warn, ports.save);
    expect(ports.save).toHaveBeenCalledWith(expect.objectContaining({ entries: [] }));
    expect(ports.resolveHistory).not.toHaveBeenCalled();
    expect(ports.schedule).not.toHaveBeenCalled();
  });

  it("retries an unsuccessful native ID read without loading, claiming or warning on the failure", async () => {
    const { ports, lifetime, run } = setup();
    ports.readNativeId.mockRejectedValueOnce(new Error("unavailable"));
    await run();
    expect(lifetime.initialization).toBeNull();
    expect(lifetime.coldRestoreSpent).toBe(false);
    expect(ports.load).not.toHaveBeenCalled();
    expect(ports.save).not.toHaveBeenCalled();
    expect(ports.warn).not.toHaveBeenCalled();
    await run();
    expect(ports.readNativeId).toHaveBeenCalledTimes(2);
    expect(ports.save).toHaveBeenCalledTimes(1);
  });

  it.each([null, { ...enabled, enabled: false }, { ...enabled, workspaceRoot: "/other" }])(
    "ignores a native ID received after the selection became %j",
    async (selection) => {
      const { ports, run } = setup();
      const native = deferred<string>();
      ports.readNativeId.mockReturnValue(native.promise);
      const pending = run();
      ports.selection.mockReturnValue(selection);
      native.resolve("current");
      await pending;
      expect(ports.load).not.toHaveBeenCalled();
      expect(ports.save).not.toHaveBeenCalled();
      expect(ports.createTracker).not.toHaveBeenCalled();
    },
  );

  it("traces a stale in-flight file check but does not open, mark, flush, or warn", async () => {
    const saved = entry("in flight");
    const { ports, tracker, run } = setup([saved]);
    const history = deferred<string>();
    ports.resolveHistory.mockReturnValue(history.promise);
    const pending = run();
    await Promise.resolve();
    expect(ports.resolveHistory).toHaveBeenCalledWith(saved.path);
    ports.selection.mockReturnValue({ ...enabled, workspaceRoot: "/other" });
    history.resolve(saved.path);
    await pending;
    expect(ports.trace).toHaveBeenCalledExactlyOnceWith({
      entry: saved,
      status: "skipped",
      reason: "workspace changed",
    });
    expect(ports.openHistory).not.toHaveBeenCalled();
    expect(tracker.markObserved).not.toHaveBeenCalled();
    expect(tracker.flush).not.toHaveBeenCalled();
    expect(ports.warn).not.toHaveBeenCalled();
  });

  it("traces a late task refusal without writing through a replaced tracker", async () => {
    const saved = task("late-task", "idle");
    const { ports, lifetime, tracker, run } = setup([saved]);
    const started = deferred<void>();
    const taskResult = deferred<Awaited<ReturnType<typeof ports.openTask>>>();
    ports.openTask.mockImplementation(() => {
      started.resolve();
      return taskResult.promise;
    });
    const pending = run();
    await started.promise;
    lifetime.tracker = { ...tracker };
    taskResult.resolve({ action: "skip", reason: "task refused" });
    await pending;
    expect(ports.trace).toHaveBeenCalledExactlyOnceWith({
      entry: saved,
      status: "skipped",
      reason: "task refused",
    });
    expect(tracker.markObserved).not.toHaveBeenCalled();
    expect(tracker.flush).not.toHaveBeenCalled();
    expect(ports.warn).not.toHaveBeenCalled();
  });

  it("settles a frontend-only reset after 20 seconds using current facts, except after tracker replacement", async () => {
    const live = entry("still-open");
    const old = entry("discard");
    const { ports, tracker, lifetime, run } = setup([live, old], "current");
    await run();
    expect(ports.resolveHistory).not.toHaveBeenCalled();
    const [[settle, delay]] = ports.schedule.mock.calls;
    expect(delay).toBe(20_000);
    expect(tracker.flush).not.toHaveBeenCalled();
    const fact: SessionRestoreTabFact = {
      sessionId: live.sessionId,
      label: live.label,
      path: live.path,
      role: "other",
      status: "idle",
      ended: false,
      taskPath: null,
      runId: null,
    };
    ports.facts.mockReturnValue([fact]);
    settle();
    expect(tracker.markObserved).toHaveBeenCalledExactlyOnceWith([old.path]);
    before(tracker.markObserved, tracker.flush);
    lifetime.tracker = { ...tracker };
    settle();
    expect(tracker.flush).toHaveBeenCalledTimes(1);
  });

  it("disposes and clears when disabled, then starts tracking without restoring when enabled", async () => {
    const { ports, tracker, lifetime, run } = setup([entry("forgotten")]);
    lifetime.tracker = tracker;
    lifetime.initialization = { root };
    await run({ ...enabled, enabled: false });
    expect(lifetime.initialization).toBeNull();
    expect(lifetime.tracker).toBeNull();
    expect(ports.clear).toHaveBeenCalledExactlyOnceWith(root);
    before(tracker.dispose, ports.clear);
    expect(ports.readNativeId).not.toHaveBeenCalled();
    ports.load.mockReturnValue({ state: "empty" });
    await run();
    expect(lifetime.tracker).toBe(tracker);
    expect(ports.resolveHistory).not.toHaveBeenCalled();
    expect(ports.schedule).not.toHaveBeenCalled();
  });

  it("does not spend a cold restore twice on one mount even if another root has a foreign native ID", async () => {
    const { ports, run } = setup([entry("first")]);
    await run();
    const other = { ...enabled, workspaceRoot: "/other" };
    ports.selection.mockReturnValue(other);
    await run(other);
    expect(ports.load.mock.calls).toEqual([[root], ["/other"]]);
    expect(ports.openHistory).toHaveBeenCalledTimes(1);
    expect(ports.schedule).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["cold", "previous", true],
    ["after a reload", "current", true],
    ["off", "previous", false],
  ])("reports the workspace settled once it is done: %s", async (_case, backendId, on) => {
    const { ports, run } = setup([entry("idle")], backendId);
    ports.selection.mockReturnValue({ workspaceRoot: root, enabled: on });
    await run({ workspaceRoot: root, enabled: on });
    expect(ports.settled).toHaveBeenCalledExactlyOnceWith(root);
    for (const order of ports.openHistory.mock.invocationCallOrder) {
      expect(order).toBeLessThan(ports.settled.mock.invocationCallOrder[0]);
    }
  });
});
