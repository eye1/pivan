import { describe, expect, it, vi } from "vitest";
import {
  createSetupWorkflow,
  type SetupCapabilities,
} from "../features/onboarding/application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../features/onboarding/domain/workspaceActionGate";
import type {
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
} from "../shared/onboarding";

const gate = evaluateWorkspaceActionGate({ checks: [], setupLog: [] }, false);
const clonePlan: WorkspaceClonePlan = {
  remote: "https://host/team/repo.git",
  targetPath: "/fixture/repo",
  parentPath: "/fixture",
  command: ["git", "clone", "https://host/team/repo.git", "/fixture/repo"],
  canClone: true,
  targetExists: false,
  errors: [],
};
const scaffoldPlan: WorkspaceScaffoldPlan = {
  targetPath: "/fixture/new",
  parentPath: "/fixture",
  canCreate: true,
  targetExists: false,
  targetEmpty: true,
  fileCount: 2,
  directoryCount: 1,
  entries: [],
  errors: [],
};
const summary = { root: "/fixture/repo" };
const validation = { path: summary.root, valid: true, markers: [], errors: [] };
const state: WorkspaceSetupState = {
  hasWorkspace: true,
  workspaceRoot: summary.root,
  validation,
  recommendedPath: "/fixture/new",
  cloneRemote: clonePlan.remote,
  cloneCommand: clonePlan.command,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
function fixture() {
  const native = {
    getWorkspaceSetupState: vi.fn(async () => state),
    selectWorkspaceRoot: vi.fn(async (_path: string) => summary),
    prepareWorkspaceClone: vi.fn(async (_path: string, _remote: string) => clonePlan),
    cloneWorkspace: vi.fn(async (_path: string, _confirmed: boolean, _remote: string) => ({
      targetPath: summary.root,
      selected: true,
      validation,
      workspace: summary as typeof summary | null,
    })),
    prepareWorkspaceScaffold: vi.fn(async (_path: string) => scaffoldPlan),
    createWorkspaceScaffold: vi.fn(async (_path: string, _confirmed: boolean) => summary),
  } satisfies SetupCapabilities<typeof summary>;
  return { native, workflow: createSetupWorkflow(native) };
}

describe("onboarding capability workflow (real policy/sequencing, native IO doubled)", () => {
  it("prepares without mutation, binds exact review and refreshes facts before success", async () => {
    const { native, workflow } = fixture();
    const review = await workflow.prepareClone(clonePlan.targetPath, clonePlan.remote);
    expect(review?.plan).toBe(clonePlan);
    expect(native.cloneWorkspace).not.toHaveBeenCalled();
    const refreshed = deferred<WorkspaceSetupState>();
    native.getWorkspaceSetupState.mockReturnValueOnce(refreshed.promise);
    let settled = false;
    const confirmation = workflow.confirmClone(review, gate).then((result) => {
      settled = true;
      return result;
    });
    await Promise.resolve();
    expect(native.cloneWorkspace).toHaveBeenCalledWith(
      clonePlan.targetPath,
      true,
      clonePlan.remote,
    );
    expect(settled).toBe(false);
    refreshed.resolve(state);
    expect(await confirmation).toEqual({ kind: "connected", summary, setupState: state });
  });
  it("invalidates edited clone reviews and rejects older in-flight preparations", async () => {
    const { native, workflow } = fixture();
    const pending = deferred<WorkspaceClonePlan>();
    native.prepareWorkspaceClone.mockReturnValueOnce(pending.promise);
    const old = workflow.prepareClone("/old", clonePlan.remote);
    const current = await workflow.prepareClone(clonePlan.targetPath, clonePlan.remote);
    pending.resolve({ ...clonePlan, targetPath: "/old" });
    expect(await old).toBeNull();
    workflow.invalidateClone();
    expect(await workflow.confirmClone(current, gate)).toBeNull();
    expect(native.cloneWorkspace).not.toHaveBeenCalled();
  });
  it("rejects superseded scaffold success and failure without replacing current review", async () => {
    const { native, workflow } = fixture();
    const old = deferred<WorkspaceScaffoldPlan>();
    native.prepareWorkspaceScaffold.mockReturnValueOnce(old.promise);
    const stale = workflow.prepareScaffold("/old");
    const current = await workflow.prepareScaffold(scaffoldPlan.targetPath);
    old.reject(new Error("old preparation failed"));
    expect(await stale).toBeNull();
    expect(await workflow.confirmScaffold(current, gate)).toEqual({
      kind: "connected",
      summary,
      setupState: state,
    });
    expect(native.createWorkspaceScaffold).toHaveBeenCalledWith(scaffoldPlan.targetPath, true);
    workflow.invalidateScaffold();
    expect(await workflow.confirmScaffold(current, gate)).toBeNull();
    expect(native.createWorkspaceScaffold).toHaveBeenCalledTimes(1);
  });
  it("refuses blocked/null/error reviews without native mutation or selected-state refresh", async () => {
    const { native, workflow } = fixture();
    const clone = await workflow.prepareClone(clonePlan.targetPath, clonePlan.remote);
    const scaffold = await workflow.prepareScaffold(scaffoldPlan.targetPath);
    const blocked = evaluateWorkspaceActionGate(null, true);
    expect(await workflow.connect(summary.root, blocked)).toBeNull();
    expect(await workflow.confirmClone(clone, blocked)).toBeNull();
    expect(await workflow.confirmScaffold(scaffold, blocked)).toBeNull();
    expect(await workflow.confirmClone(null, gate)).toBeNull();
    expect(await workflow.confirmScaffold(null, gate)).toBeNull();
    native.prepareWorkspaceClone.mockResolvedValueOnce({ ...clonePlan, canClone: false });
    expect(
      await workflow.confirmClone(await workflow.prepareClone("/bad", clonePlan.remote), gate),
    ).toBeNull();
    expect(native.cloneWorkspace).not.toHaveBeenCalled();
    expect(native.createWorkspaceScaffold).not.toHaveBeenCalled();
    expect(native.selectWorkspaceRoot).not.toHaveBeenCalled();
    expect(native.getWorkspaceSetupState).not.toHaveBeenCalled();
  });
  it("retains incompatible clone facts without declaring selected workspace", async () => {
    const { native, workflow } = fixture();
    native.cloneWorkspace.mockResolvedValueOnce({
      targetPath: "/fixture/retained",
      selected: false,
      validation: { ...validation, valid: false },
      workspace: null,
    });
    const result = await workflow.confirmClone(
      await workflow.prepareClone(clonePlan.targetPath, clonePlan.remote),
      gate,
    );
    expect(result).toEqual({
      kind: "incompatible",
      validation: { ...validation, valid: false },
      message:
        "Clone completed, but the repository is not a compatible Pivan workspace. The cloned files were retained at /fixture/retained.",
    });
    expect(native.getWorkspaceSetupState).not.toHaveBeenCalled();
  });
  it("propagates active prepare, confirmation and refresh failures unchanged", async () => {
    const { native, workflow } = fixture();
    const failure = new Error("native revalidation refused");
    native.prepareWorkspaceClone.mockRejectedValueOnce(failure);
    await expect(workflow.prepareClone("/bad", clonePlan.remote)).rejects.toBe(failure);
    const review = await workflow.prepareScaffold(scaffoldPlan.targetPath);
    native.createWorkspaceScaffold.mockRejectedValueOnce(failure);
    await expect(workflow.confirmScaffold(review, gate)).rejects.toBe(failure);
    expect(native.getWorkspaceSetupState).not.toHaveBeenCalled();
    native.getWorkspaceSetupState.mockRejectedValueOnce(failure);
    await expect(workflow.connect(summary.root, gate)).rejects.toBe(failure);
  });
  it.each(["resolve", "reject"] as const)(
    "ignores disposed native completion (%s), without starting follow-up IO",
    async (finish) => {
      const { native, workflow } = fixture();
      const pending = deferred<typeof summary>();
      native.selectWorkspaceRoot.mockReturnValueOnce(pending.promise);
      const result = workflow.connect(summary.root, gate);
      workflow.dispose();
      if (finish === "resolve") pending.resolve(summary);
      else pending.reject(new Error("late native failure"));
      expect(await result).toBeNull();
      expect(native.selectWorkspaceRoot).toHaveBeenCalledTimes(1);
      expect(native.getWorkspaceSetupState).not.toHaveBeenCalled();
      expect(await workflow.prepareScaffold("/unused")).toBeNull();
      expect(native.prepareWorkspaceScaffold).not.toHaveBeenCalled();
    },
  );
  it("suppresses a setup refresh already in flight when disposed", async () => {
    const { native, workflow } = fixture();
    const pending = deferred<WorkspaceSetupState>();
    native.getWorkspaceSetupState.mockReturnValueOnce(pending.promise);
    const result = workflow.connect(summary.root, gate);
    await Promise.resolve();
    expect(native.getWorkspaceSetupState).toHaveBeenCalledTimes(1);
    workflow.dispose();
    pending.resolve(state);
    expect(await result).toBeNull();
  });
});
