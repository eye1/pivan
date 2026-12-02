import {
  cloneWorkspace,
  createWorkspaceScaffold,
  getWorkspaceSetupState,
  pickDirectory,
  pickWorkspaceRoot,
  prepareWorkspaceClone,
  prepareWorkspaceScaffold,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../../../services/workspace";
import { runPiReadinessCheck } from "../../../services/piReadiness";
import type { WorkspaceSummary } from "../../../types";
import type { SetupCapabilities } from "../application/setupWorkflow";

export const setupNative = {
  cloneWorkspace,
  createWorkspaceScaffold,
  getWorkspaceSetupState,
  pickDirectory,
  pickWorkspaceRoot,
  prepareWorkspaceClone,
  prepareWorkspaceScaffold,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
  runPiReadinessCheck,
} satisfies SetupCapabilities<WorkspaceSummary> & Record<string, unknown>;
