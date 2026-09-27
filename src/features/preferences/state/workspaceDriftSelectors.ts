import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";

export const selectWorkspaceDrift = createSelector(
  [
    (state: RootState) => state.workspace.summary?.root ?? null,
    (state: RootState) => state.workspaceDrift,
  ],
  (root, state) => {
    const current = root !== null && state.root === root;
    const status = current ? state.status : "unchecked";
    const check = current ? state.check : null;
    const checkedAt = current ? state.checkedAt : null;
    const error = current ? state.error : null;
    const warning =
      status === "ready" && (check?.status === "warning" || check?.status === "failed");
    const label = !root
      ? "Unavailable — select a workspace"
      : status === "checking"
        ? "Checking workspace template…"
        : status === "error"
          ? "Workspace template check failed"
          : status === "ready" && check?.status === "passed"
            ? "Template-owned files match"
            : warning
              ? "Workspace template drift detected"
              : "Workspace template not checked";
    const details = [
      check?.explanation,
      check?.outputSummary,
      check?.remediationCommand ? `Guidance: ${check.remediationCommand}` : null,
      check?.docsUrl ? `Docs: ${check.docsUrl}` : null,
    ].filter((value): value is string => Boolean(value));
    return {
      root,
      status,
      label,
      warning,
      error,
      checkedAt,
      details,
      canRecheck: Boolean(current && state.lifetime && status !== "checking"),
      summary: [
        `Current workspace template: ${label}`,
        `Selected root: ${root ?? "none"}`,
        `Checked at: ${checkedAt ?? "not completed"}`,
        ...(error ? [`Error: ${error}`] : []),
        ...details,
      ].join("\n"),
    };
  },
);
