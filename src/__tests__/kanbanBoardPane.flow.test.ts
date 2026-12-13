import { expect, it, vi } from "vitest";
import { resolveBoardResumePaths } from "../features/kanban/application/boardResumePaths";
import {
  createKanbanBoardActions,
  type ConfirmedStartDispatcherHandler,
  type ResumeDispatcherHandler,
} from "../features/kanban/state/kanbanBoardActions";
import { startDialogClosed } from "../features/kanban/state/kanbanStartDialogSlice";
import { createTestStore, makeTaskSummary } from "./factories/index";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const workspace = "/ws";
const task = makeTaskSummary();
const gates = { qaManualSmoke: true, reviewPr: true, deployRelease: true };
const overrides = { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" } as const;

function setup() {
  const store = createTestStore();
  const pending = vi.fn<(pending: boolean) => void>();
  const notice = vi.fn<(message: string | null) => void>();
  const actions = createKanbanBoardActions(store, pending, notice);
  const start = vi.fn<ConfirmedStartDispatcherHandler>().mockResolvedValue(undefined);
  const resume = vi.fn<ResumeDispatcherHandler>().mockResolvedValue(undefined);
  return { store, actions, start, resume, pending, notice };
}

it("Cancel, stale targets and missing adapters never hand off Start", async () => {
  const { store, actions, start } = setup();
  const before = store.getState();
  actions.openStart(undefined, task);
  expect(store.getState()).toBe(before);
  actions.openStart(workspace, task);
  await actions.start(workspace, undefined, task);
  await actions.start("/other", start, task);
  await actions.start(workspace, start, { ...task, path: "/other-task" });
  expect(store.getState().kanbanStartDialog.target).toEqual({
    workspaceRoot: workspace,
    taskPath: task.path,
  });
  store.dispatch(startDialogClosed());
  await actions.start(workspace, start, task);
  expect(start).not.toHaveBeenCalled();
  expect(store.getState()).toEqual(before);
});

it.each([
  { name: "defaults", withOverrides: false, stay: false, args: [task, gates] },
  { name: "model and thinking", withOverrides: true, stay: false, args: [task, gates, overrides] },
  {
    name: "Stay in Kanban",
    withOverrides: true,
    stay: true,
    args: [task, gates, overrides, { stayInKanban: true }],
  },
])(
  "hands off Start with $name and blocks overlapping actions",
  async ({ withOverrides, stay, args }) => {
    const { store, actions, start, resume } = setup();
    const waiting = deferred<void>();
    start.mockReturnValueOnce(waiting.promise);
    actions.openStart(workspace, task);
    const started = actions.start(
      workspace,
      start,
      task,
      gates,
      withOverrides ? overrides : undefined,
      { stayInKanban: stay },
    );
    expect(store.getState().kanbanStartDialog).toEqual({
      target: null,
      pending: true,
      failure: null,
    });
    expect(store.getState().uiPrefs.kanbanStayInKanbanByWorkspace[workspace]).toBe(stay);
    await actions.start(workspace, start, task);
    await actions.resume(resume, task);
    expect(start).toHaveBeenCalledExactlyOnceWith(...args);
    expect(resume).not.toHaveBeenCalled();
    waiting.resolve();
    await started;
    expect(store.getState().kanbanStartDialog).toEqual({
      target: null,
      pending: false,
      failure: null,
    });
  },
);

it("retains a scoped Start failure after the handoff closes the dialog", async () => {
  const { store, actions, start } = setup();
  start.mockRejectedValueOnce(new Error("Start refused"));
  actions.openStart(workspace, task);
  await actions.start(workspace, start, task);
  expect(store.getState().kanbanStartDialog).toEqual({
    target: null,
    pending: false,
    failure: {
      workspaceRoot: workspace,
      taskPath: task.path,
      taskId: task.id,
      message: "Start refused",
    },
  });
});

it("keeps Resume duplicate-safe and retries only on a fresh gesture after refusal", async () => {
  const { store, actions, start, resume, pending, notice } = setup();
  const waiting = deferred<void>();
  resume.mockReturnValueOnce(waiting.promise);
  const before = store.getState();
  const resumed = actions.resume(resume, task);
  await actions.resume(resume, task);
  actions.openStart(workspace, task);
  await actions.start(workspace, start, task);
  expect(resume).toHaveBeenCalledExactlyOnceWith(task);
  expect(start).not.toHaveBeenCalled();
  expect(pending.mock.calls).toEqual([[true]]);
  expect(store.getState()).toBe(before);
  waiting.reject(new Error("Resume admission refused"));
  await resumed;
  expect(pending.mock.calls).toEqual([[true], [false]]);
  expect(notice.mock.calls).toEqual([[null], ["Resume admission refused"]]);
  await actions.resume(resume, task);
  expect(resume).toHaveBeenCalledTimes(2);
  expect(notice).toHaveBeenLastCalledWith(null);
  expect(pending).toHaveBeenLastCalledWith(false);
  expect(store.getState()).toBe(before);
});

const lookup = (sessionPath: string) => ({
  taskPath: task.path,
  sessionPath,
  lookupKey: sessionPath,
});

it.each(["missing file", "lookup error"])("publishes no usable path for %s", async (scenario) => {
  const path = "/fixture/run.jsonl";
  const result = deferred<unknown>();
  const resolve = vi.fn(async () => {
    if (scenario === "lookup error") throw new Error("missing");
    return null;
  });
  resolveBoardResumePaths([lookup(path)], resolve, result.resolve);
  expect(await result.promise).toEqual({ [task.path]: { lookupKey: path, path: null } });
  expect(resolve).toHaveBeenCalledExactlyOnceWith(path);
});

it("does not start resolution for an empty batch", async () => {
  const result = deferred<unknown>();
  const resolve = vi.fn();
  resolveBoardResumePaths([], resolve, result.resolve);
  expect(await result.promise).toEqual({});
  expect(resolve).not.toHaveBeenCalled();
});

it("cancels the obsolete request, publishes the replacement and resolves on cold remount", async () => {
  const old = deferred<string | null>();
  const newPath = "/fixture/new.jsonl";
  const resolve = vi
    .fn<(path: string) => Promise<string | null>>()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(newPath)
    .mockResolvedValueOnce(null);
  const publishObsolete = vi.fn();
  const cancel = resolveBoardResumePaths([lookup("/fixture/old.jsonl")], resolve, publishObsolete);
  cancel();
  const latest = deferred<unknown>();
  resolveBoardResumePaths([lookup(newPath)], resolve, latest.resolve);
  old.resolve("/fixture/old.jsonl");
  expect(await latest.promise).toEqual({ [task.path]: { lookupKey: newPath, path: newPath } });
  expect(publishObsolete).not.toHaveBeenCalled();
  const remount = deferred<unknown>();
  resolveBoardResumePaths([lookup(newPath)], resolve, remount.resolve);
  expect(await remount.promise).toEqual({ [task.path]: { lookupKey: newPath, path: null } });
  expect(resolve.mock.calls).toEqual([["/fixture/old.jsonl"], [newPath], [newPath]]);
});
