import type { WorkspaceActionGate } from "./workspaceActionGate";

export const setupPickerMessages = {
  select: "Choose a folder to validate an existing Pivan workspace.",
  clone: "Choose a destination folder before reviewing the clone command.",
  scaffold: "Choose a destination folder before reviewing the workspace scaffold.",
};

export function blockedSetupMessage(gate: WorkspaceActionGate) {
  return (
    gate.summary ??
    "Resolve required setup prerequisites before selecting, cloning, or creating a workspace."
  );
}

export function validationMessage(valid: boolean) {
  return valid
    ? "Workspace markers look good. You can connect this folder."
    : "This folder is not a compatible Pivan workspace yet.";
}

export function cloneReviewMessage(canClone: boolean) {
  return canClone
    ? "Review the command below, then confirm only if this target path is correct."
    : "Clone target needs attention before git clone can run.";
}

export function scaffoldReviewMessage(canCreate: boolean) {
  return canCreate
    ? "Review the scaffold summary, then confirm only if this empty destination is correct."
    : "Scaffold destination needs attention before Pivan can create files.";
}

export function incompatibleCloneMessage(targetPath: string) {
  return `Clone completed, but the repository is not a compatible Pivan workspace. The cloned files were retained at ${targetPath}.`;
}
