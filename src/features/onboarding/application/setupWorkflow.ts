import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../../../shared/onboarding";
import {
  blockedSetupMessage,
  cloneReviewMessage,
  incompatibleCloneMessage,
  scaffoldReviewMessage,
  setupPickerMessages,
  validationMessage,
} from "../domain/setupMessages";
import type { WorkspaceActionGate } from "../domain/workspaceActionGate";
import {
  cloneTargetForDestination,
  joinPath,
  lastPathSegment,
} from "../domain/workspaceSetupHelpers";

export type ReviewedPlan<P> = { plan: P; revision: number };

export interface SetupCapabilities<Workspace extends { root: string }> {
  getWorkspaceSetupState(): Promise<WorkspaceSetupState>;
  pickWorkspaceRoot(): Promise<string | null>;
  pickDirectory(title: string): Promise<string | null>;
  validateWorkspaceRoot(path: string): Promise<WorkspaceValidationResult>;
  selectWorkspaceRoot(path: string): Promise<Workspace>;
  prepareWorkspaceClone(targetPath: string, remote: string): Promise<WorkspaceClonePlan>;
  cloneWorkspace(
    targetPath: string,
    confirmed: boolean,
    remote: string,
  ): Promise<{
    targetPath: string;
    selected: boolean;
    validation: WorkspaceValidationResult;
    workspace: Workspace | null;
  }>;
  prepareWorkspaceScaffold(targetPath: string): Promise<WorkspaceScaffoldPlan>;
  createWorkspaceScaffold(targetPath: string, confirmed: boolean): Promise<Workspace>;
  runPrerequisiteChecks(path?: string): Promise<PrerequisiteCheckReport>;
  runPiReadinessCheck(): Promise<PiReadinessReport>;
}

type SetupFailure = { kind: "failed"; error: unknown; verb: string };
type CheckResult<Report> = { kind: "started" } | { kind: "checked"; report: Report } | SetupFailure;

export type ConnectedWorkspace<Workspace> = {
  kind: "connected";
  summary: Workspace;
  setupState: WorkspaceSetupState;
};

export type WorkspaceAction<Workspace> = {
  gate: WorkspaceActionGate;
  onStart: () => void;
  onConnected: (outcome: ConnectedWorkspace<Workspace>) => void;
};

export type SetupOutcome =
  | { kind: "loaded"; state: WorkspaceSetupState }
  | { kind: "selected"; path: string }
  | { kind: "validated"; validation: WorkspaceValidationResult; message: string }
  | { kind: "cloneTargetPicked" | "scaffoldTargetPicked"; path: string }
  | { kind: "cloneReviewed"; review: ReviewedPlan<WorkspaceClonePlan>; message: string }
  | { kind: "scaffoldReviewed"; review: ReviewedPlan<WorkspaceScaffoldPlan>; message?: string }
  | { kind: "incompatible"; validation: WorkspaceValidationResult; message: string }
  | { kind: "blocked" | "cancelled"; message: string }
  | SetupFailure
  | { kind: "prerequisites"; result: CheckResult<PrerequisiteCheckReport> }
  | { kind: "piReadiness"; result: CheckResult<PiReadinessReport> };

export function createSetupWorkflow<Workspace extends { root: string }>(
  native: SetupCapabilities<Workspace>,
  observe: (outcome: SetupOutcome) => void,
) {
  let active = true;
  let cloneRevision = 0;
  let scaffoldRevision = 0;

  function publish(outcome: SetupOutcome) {
    if (active) observe(outcome);
  }

  async function workspaceAction(
    { gate, onStart }: WorkspaceAction<Workspace>,
    verb: string,
    act: () => Promise<void>,
  ) {
    if (!active) return;
    if (gate.blocked) {
      publish({ kind: "blocked", message: blockedSetupMessage(gate) });
      return;
    }
    onStart();
    try {
      await act();
    } catch (error) {
      publish({ kind: "failed", error, verb });
    }
  }

  async function check<Report>(
    read: () => Promise<Report>,
    report: (result: CheckResult<Report>) => SetupOutcome,
    verb: string,
  ) {
    if (!active) return;
    publish(report({ kind: "started" }));
    try {
      publish(report({ kind: "checked", report: await read() }));
    } catch (error) {
      publish(report({ kind: "failed", error, verb }));
    }
  }

  function checkPrerequisites(path?: string | null) {
    return check(
      () => native.runPrerequisiteChecks(path || undefined),
      (result) => ({ kind: "prerequisites", result }),
      "run prerequisite checks",
    );
  }

  function checkPiReadiness() {
    return check(
      () => native.runPiReadinessCheck(),
      (result) => ({ kind: "piReadiness", result }),
      "check Pi readiness",
    );
  }

  async function publishConnected(summary: Workspace, action: WorkspaceAction<Workspace>) {
    if (!active) return;
    const setupState = await native.getWorkspaceSetupState();
    if (active) action.onConnected({ kind: "connected", summary, setupState });
  }

  async function validate(path: string) {
    const validation = await native.validateWorkspaceRoot(path);
    publish({ kind: "validated", validation, message: validationMessage(validation.valid) });
    if (validation.valid) await checkPrerequisites(path);
  }

  async function reviewClone(targetPath: string, remote: string) {
    const revision = ++cloneRevision;
    try {
      const plan = await native.prepareWorkspaceClone(targetPath, remote);
      if (revision === cloneRevision) {
        publish({
          kind: "cloneReviewed",
          review: { plan, revision },
          message: cloneReviewMessage(plan.canClone),
        });
      }
    } catch (error) {
      if (active && revision === cloneRevision) throw error;
    }
  }

  async function reviewScaffold(targetPath: string, initial = false) {
    const revision = ++scaffoldRevision;
    try {
      const plan = await native.prepareWorkspaceScaffold(targetPath);
      if (revision === scaffoldRevision) {
        publish({
          kind: "scaffoldReviewed",
          review: { plan, revision },
          message: initial ? undefined : scaffoldReviewMessage(plan.canCreate),
        });
      }
    } catch (error) {
      if (!initial && active && revision === scaffoldRevision) throw error;
    }
  }

  return {
    isActive: () => active,
    dispose: () => {
      active = false;
    },
    invalidateClone: () => {
      cloneRevision += 1;
    },
    async load() {
      if (!active) return;
      try {
        const state = await native.getWorkspaceSetupState();
        if (!active) return;
        publish({ kind: "loaded", state });
        void reviewScaffold(state.recommendedPath, true);
        void checkPrerequisites(state.workspaceRoot);
        void checkPiReadiness();
      } catch (error) {
        publish({ kind: "failed", error, verb: "load workspace setup" });
      }
    },
    checkPrerequisites,
    checkPiReadiness,
    pickSelected(action: WorkspaceAction<Workspace>) {
      return workspaceAction(action, "choose workspace folder", async () => {
        const path = await native.pickWorkspaceRoot();
        if (!active) return;
        if (!path) {
          publish({ kind: "cancelled", message: setupPickerMessages.select });
          return;
        }
        publish({ kind: "selected", path });
        await validate(path);
      });
    },
    validateSelected(path: string, action: WorkspaceAction<Workspace>) {
      if (!path) return;
      return workspaceAction(action, "validate workspace", () => validate(path));
    },
    connect(path: string, action: WorkspaceAction<Workspace>) {
      return workspaceAction(action, "connect workspace", async () => {
        await publishConnected(await native.selectWorkspaceRoot(path), action);
      });
    },
    pickCloneDestination(
      remote: string,
      recommendedPath: string | undefined,
      action: WorkspaceAction<Workspace>,
    ) {
      return workspaceAction(action, "choose clone destination", async () => {
        const parent = await native.pickDirectory("Choose destination folder for repository clone");
        if (!active) return;
        if (!parent) {
          publish({ kind: "cancelled", message: setupPickerMessages.clone });
          return;
        }
        const path = cloneTargetForDestination(parent, remote, recommendedPath);
        cloneRevision += 1;
        publish({ kind: "cloneTargetPicked", path });
        await reviewClone(path, remote);
      });
    },
    prepareClone(targetPath: string, remote: string, action: WorkspaceAction<Workspace>) {
      return workspaceAction(action, "prepare clone", () => reviewClone(targetPath, remote));
    },
    confirmClone(
      reviewed: ReviewedPlan<WorkspaceClonePlan> | null,
      action: WorkspaceAction<Workspace>,
    ) {
      if (!reviewed) return;
      return workspaceAction(action, "clone workspace", async () => {
        if (reviewed.revision !== cloneRevision || !reviewed.plan.canClone) return;
        const { targetPath, remote } = reviewed.plan;
        const result = await native.cloneWorkspace(targetPath, true, remote);
        if (!active) return;
        if (!result.selected || !result.workspace) {
          publish({
            kind: "incompatible",
            validation: result.validation,
            message: incompatibleCloneMessage(result.targetPath),
          });
          return;
        }
        await publishConnected(result.workspace, action);
      });
    },
    pickScaffoldDestination(
      recommendedPath: string | undefined,
      action: WorkspaceAction<Workspace>,
    ) {
      return workspaceAction(action, "choose scaffold destination", async () => {
        const parent = await native.pickDirectory(
          "Choose destination folder for new Pivan workspace",
        );
        if (!active) return;
        if (!parent) {
          publish({ kind: "cancelled", message: setupPickerMessages.scaffold });
          return;
        }
        const path = joinPath(parent, lastPathSegment(recommendedPath));
        scaffoldRevision += 1;
        publish({ kind: "scaffoldTargetPicked", path });
        await reviewScaffold(path);
      });
    },
    prepareScaffold(targetPath: string, action: WorkspaceAction<Workspace>) {
      return workspaceAction(action, "prepare workspace scaffold", () =>
        reviewScaffold(targetPath),
      );
    },
    confirmScaffold(
      reviewed: ReviewedPlan<WorkspaceScaffoldPlan> | null,
      action: WorkspaceAction<Workspace>,
    ) {
      if (!reviewed) return;
      return workspaceAction(action, "create workspace scaffold", async () => {
        if (reviewed.revision !== scaffoldRevision || !reviewed.plan.canCreate) return;
        await publishConnected(
          await native.createWorkspaceScaffold(reviewed.plan.targetPath, true),
          action,
        );
      });
    },
  };
}
