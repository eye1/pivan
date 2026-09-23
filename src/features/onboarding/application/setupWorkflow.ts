import type {
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../../../shared/onboarding";
import type { WorkspaceActionGate } from "../domain/workspaceActionGate";

export type ReviewedPlan<P> = { plan: P; revision: number };

export interface SetupCapabilities<Workspace extends { root: string }> {
  getWorkspaceSetupState(): Promise<WorkspaceSetupState>;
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
}

export type ConnectedWorkspace<Workspace> = {
  kind: "connected";
  summary: Workspace;
  setupState: WorkspaceSetupState;
};

/** One mounted setup lifetime. React owns form/review values; this owns only validity
 * generations and effect sequencing. null means disposed/superseded/refused: do not
 * publish UI facts or success callbacks. Native mutations already admitted continue.
 * Current native errors propagate unchanged; stale/disposed results and errors do not.
 */
export function createSetupWorkflow<Workspace extends { root: string }>(
  native: SetupCapabilities<Workspace>,
) {
  let active = true;
  let cloneRevision = 0;
  let scaffoldRevision = 0;

  async function review<P>(
    prepare: () => Promise<P>,
    revision: number,
    isCurrent: () => boolean,
  ): Promise<ReviewedPlan<P> | null> {
    if (!active) return null;
    try {
      const plan = await prepare();
      return active && isCurrent() ? { plan, revision } : null;
    } catch (error) {
      if (active && isCurrent()) throw error;
      return null;
    }
  }

  async function refresh(summary: Workspace): Promise<ConnectedWorkspace<Workspace> | null> {
    if (!active) return null;
    const setupState = await native.getWorkspaceSetupState();
    return active ? { kind: "connected", summary, setupState } : null;
  }

  async function connect(path: string, gate: WorkspaceActionGate) {
    if (!active || gate.blocked) return null;
    try {
      return await refresh(await native.selectWorkspaceRoot(path));
    } catch (error) {
      if (active) throw error;
      return null;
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
    invalidateScaffold: () => {
      scaffoldRevision += 1;
    },
    prepareClone(targetPath: string, remote: string) {
      const revision = ++cloneRevision;
      return review(
        () => native.prepareWorkspaceClone(targetPath, remote),
        revision,
        () => revision === cloneRevision,
      );
    },
    prepareScaffold(targetPath: string) {
      const revision = ++scaffoldRevision;
      return review(
        () => native.prepareWorkspaceScaffold(targetPath),
        revision,
        () => revision === scaffoldRevision,
      );
    },
    connect,
    async confirmClone(
      reviewed: ReviewedPlan<WorkspaceClonePlan> | null,
      gate: WorkspaceActionGate,
    ) {
      if (
        !active ||
        gate.blocked ||
        !reviewed ||
        reviewed.revision !== cloneRevision ||
        !reviewed.plan.canClone
      )
        return null;
      const { plan } = reviewed;
      try {
        const result = await native.cloneWorkspace(plan.targetPath, true, plan.remote);
        if (!active) return null;
        if (!result.selected || !result.workspace) {
          return {
            kind: "incompatible" as const,
            validation: result.validation,
            message: `Clone completed, but the repository is not a compatible Pivan workspace. The cloned files were retained at ${result.targetPath}.`,
          };
        }
        return await refresh(result.workspace);
      } catch (error) {
        if (active) throw error;
        return null;
      }
    },
    async confirmScaffold(
      reviewed: ReviewedPlan<WorkspaceScaffoldPlan> | null,
      gate: WorkspaceActionGate,
    ) {
      if (
        !active ||
        gate.blocked ||
        !reviewed ||
        reviewed.revision !== scaffoldRevision ||
        !reviewed.plan.canCreate
      )
        return null;
      try {
        return await refresh(await native.createWorkspaceScaffold(reviewed.plan.targetPath, true));
      } catch (error) {
        if (active) throw error;
        return null;
      }
    },
  };
}
