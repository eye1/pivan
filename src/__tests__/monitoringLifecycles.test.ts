import { beforeEach, expect, it, vi } from "vitest";
import { observeLocalMonitor } from "../features/monitoring/application/localMonitor";
import { observeRemoteMonitor } from "../features/monitoring/application/remoteMonitor";
import {
  onCiMonitorSnapshot,
  startCiMonitorScheduler,
  stopCiMonitorScheduler,
  recordLocalCiHistoryError,
} from "../services/ciMonitor";
import {
  onRemoteCiMonitorSnapshot,
  startRemoteCiMonitorScheduler,
  stopRemoteCiMonitorScheduler,
} from "../services/remoteCiMonitor";
import { makeCiMonitorSnapshot, makeWorkspaceCiMonitorRecord } from "./factories";
import { createRemoteCiIdleSnapshot } from "../features/monitoring/domain/remoteCiMonitorPolicy";

const transport = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: transport.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: transport.listen }));
const checkedAt = "2026-09-23T10:00:00Z";
const request = { workspaceRoot: "/ws", trackedPrTasks: [], intervalMs: 60_000 };
function localPorts() {
  return {
    subscribe: onCiMonitorSnapshot,
    start: startCiMonitorScheduler,
    stop: stopCiMonitorScheduler,
    recordHistoryError: recordLocalCiHistoryError,
    now: () => 123,
    checkedAt: () => checkedAt,
    sweepStarted: vi.fn(),
    snapshotReceived: vi.fn(),
    sweepFailed: vi.fn(),
    networkUnavailable: vi.fn(),
    networkCleared: vi.fn(),
  };
}
function remotePorts() {
  return {
    subscribe: onRemoteCiMonitorSnapshot,
    start: startRemoteCiMonitorScheduler,
    stop: stopRemoteCiMonitorScheduler,
    checkedAt: () => checkedAt,
    idleDetected: vi.fn(),
    sweepStarted: vi.fn(),
    snapshotReceived: vi.fn(),
    sweepFailed: vi.fn(),
  };
}
async function flush() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetAllMocks();
  transport.invoke.mockResolvedValue(undefined);
  transport.listen.mockResolvedValue(vi.fn());
});

it("disposes delayed local registration without starting native work or retaining a late failure", async () => {
  const listener = deferred<() => void>();
  const unlisten = vi.fn();
  transport.listen.mockReturnValue(listener.promise);
  const ports = localPorts();
  const dispose = observeLocalMonitor(request, ports);
  expect(transport.listen).toHaveBeenCalledWith("ci-monitor:snapshot", expect.any(Function));
  dispose();
  listener.resolve(unlisten);
  await flush();
  expect(unlisten).toHaveBeenCalledTimes(1);
  expect(transport.invoke.mock.calls).toEqual([["stop_ci_monitor_scheduler"]]);
  expect(ports.sweepFailed).not.toHaveBeenCalled();
});

it("preserves scheduler diagnostic and network classification even when native history append rejects", async () => {
  transport.invoke.mockImplementation((command) =>
    command === "start_ci_monitor_scheduler"
      ? Promise.reject(new Error("Could not resolve host: api.github.com"))
      : command === "record_local_ci_history_error"
        ? Promise.reject(new Error("disk full"))
        : Promise.resolve(),
  );
  const ports = localPorts();
  const dispose = observeLocalMonitor(request, ports);
  await flush();
  expect(transport.invoke).toHaveBeenCalledWith("start_ci_monitor_scheduler", { request });
  expect(transport.invoke).toHaveBeenCalledWith("record_local_ci_history_error", {
    request: {
      workspaceRoot: "/ws",
      monitorStage: "scheduler-start",
      summary: "Local harness check scheduler could not start",
      error: "Could not resolve host: api.github.com",
    },
  });
  expect(ports.sweepFailed).toHaveBeenCalledWith({
    checkedAt,
    error: "Could not resolve host: api.github.com",
  });
  expect(ports.networkUnavailable).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "dns", dependency: "github-cli" }),
    "CI monitor scheduler",
  );
  dispose();
});

it("keeps unavailable distinct from recovery through the production snapshot adapter", async () => {
  const ports = localPorts();
  const dispose = observeLocalMonitor(request, ports);
  await flush();
  const receive = transport.listen.mock.calls[0][1];
  const unavailable = makeCiMonitorSnapshot({
    workspaceHealth: makeWorkspaceCiMonitorRecord({
      source: "local-harness",
      state: "unavailable",
      error: "local tool missing",
    }),
  });
  receive({ payload: unavailable });
  expect(ports.snapshotReceived).toHaveBeenCalledWith(unavailable);
  expect(ports.networkCleared).not.toHaveBeenCalled();
  expect(ports.networkUnavailable).not.toHaveBeenCalled();
  const recovered = makeCiMonitorSnapshot({
    workspaceHealth: makeWorkspaceCiMonitorRecord({ source: "local-harness", state: "passed" }),
  });
  receive({ payload: recovered });
  expect(ports.networkCleared).toHaveBeenCalledWith(123);
  dispose();
  receive({ payload: unavailable });
  expect(ports.snapshotReceived).toHaveBeenCalledTimes(2);
});

it("records listener errors without starting, and ignores start rejection after disposal", async () => {
  transport.listen.mockRejectedValueOnce("listener unavailable");
  const ports = localPorts();
  const dispose = observeLocalMonitor(request, ports);
  await flush();
  expect(ports.sweepFailed).toHaveBeenCalledWith({ checkedAt, error: "listener unavailable" });
  expect(transport.invoke).toHaveBeenCalledWith("record_local_ci_history_error", {
    request: {
      workspaceRoot: "/ws",
      monitorStage: "snapshot-listener",
      summary: "Local harness check snapshot listener could not start",
      error: "listener unavailable",
    },
  });
  dispose();
  const start = deferred<void>();
  transport.invoke.mockImplementation((command) =>
    command === "start_ci_monitor_scheduler" ? start.promise : Promise.resolve(),
  );
  const next = localPorts();
  const stop = observeLocalMonitor(request, next);
  await flush();
  stop();
  const count = transport.invoke.mock.calls.length;
  start.reject("late failure");
  await flush();
  expect(next.sweepFailed).not.toHaveBeenCalled();
  expect(transport.invoke.mock.calls).toHaveLength(count);
});

it("remote idle stops without subscribing; active native payloads remain separate and late results are ignored", async () => {
  const ports = remotePorts();
  expect(observeRemoteMonitor("/ws", "", ports)).toBeUndefined();
  expect(ports.idleDetected).toHaveBeenCalledWith(createRemoteCiIdleSnapshot("/ws", checkedAt));
  expect(transport.listen).not.toHaveBeenCalled();
  const dispose = observeRemoteMonitor("/ws", "request:sha", ports)!;
  await flush();
  expect(transport.invoke).toHaveBeenCalledWith("start_remote_ci_monitor_scheduler", {
    request: { workspaceRoot: "/ws", intervalMs: 60_000 },
  });
  expect(transport.listen).toHaveBeenCalledWith("remote-ci-monitor:snapshot", expect.any(Function));
  const receive = transport.listen.mock.calls[0][1];
  receive({ payload: createRemoteCiIdleSnapshot("/other", checkedAt) });
  expect(ports.snapshotReceived).not.toHaveBeenCalled();
  const snapshot = createRemoteCiIdleSnapshot("/ws", checkedAt);
  receive({ payload: snapshot });
  expect(ports.snapshotReceived).toHaveBeenCalledWith(snapshot);
  dispose();
  receive({ payload: snapshot });
  expect(ports.snapshotReceived).toHaveBeenCalledTimes(1);
  expect(
    transport.invoke.mock.calls.filter(
      ([command]) => command === "stop_remote_ci_monitor_scheduler",
    ),
  ).toHaveLength(2);
});

it("remote start failure and late registration retain native error and cleanup semantics", async () => {
  transport.invoke.mockRejectedValueOnce("remote start failed");
  const ports = remotePorts();
  const dispose = observeRemoteMonitor("/ws", "key", ports)!;
  await flush();
  expect(ports.sweepFailed).toHaveBeenCalledWith({ checkedAt, error: "remote start failed" });
  dispose();
  const listener = deferred<() => void>();
  transport.listen.mockReturnValueOnce(listener.promise);
  const unlisten = vi.fn();
  const next = remotePorts();
  const stop = observeRemoteMonitor("/next", "key", next)!;
  stop();
  const count = transport.invoke.mock.calls.length;
  listener.resolve(unlisten);
  await flush();
  expect(unlisten).toHaveBeenCalledTimes(1);
  expect(transport.invoke.mock.calls).toHaveLength(count);
  expect(next.sweepFailed).not.toHaveBeenCalled();
});
