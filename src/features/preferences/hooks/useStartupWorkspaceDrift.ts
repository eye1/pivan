import { useEffect, useRef } from "react";
import { checkWorkspaceTemplateDrift } from "../../../services/workspace";
import { useAppDispatch } from "../../../store/hooks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import type { WorkspaceTemplateDriftReport } from "../../../shared/onboarding";

// The first selected root and its request belong to this App mount, not About.
export function useStartupWorkspaceDrift(root: string | undefined) {
  const dispatch = useAppDispatch();
  const currentRoot = useRef(root);
  const launch = useRef<{
    root: string;
    request: Promise<WorkspaceTemplateDriftReport>;
    retired: boolean;
    notified: boolean;
  } | null>(null);

  useEffect(() => {
    currentRoot.current = root;
    if (launch.current && launch.current.root !== root) launch.current.retired = true;
    if (!root) return;
    if (!launch.current) {
      launch.current = {
        root,
        request: checkWorkspaceTemplateDrift(root),
        retired: false,
        notified: false,
      };
    }
    const observation = launch.current;
    if (observation.retired || observation.root !== root) return;
    let active = true;
    void observation.request.then(
      (report) => {
        if (!active || observation.retired || observation.notified || currentRoot.current !== root)
          return;
        if (
          !report ||
          report.workspaceRoot !== root ||
          !Number.isSafeInteger(report.checkedRequiredFileCount) ||
          report.checkedRequiredFileCount <= 0 ||
          !Array.isArray(report.missingRequiredFiles) ||
          !Array.isArray(report.changedRequiredFiles) ||
          !report.missingRequiredFiles.every((path) => typeof path === "string") ||
          !report.changedRequiredFiles.every((path) => typeof path === "string") ||
          report.missingRequiredFiles.length + report.changedRequiredFiles.length === 0
        )
          return;
        observation.notified = true;
        dispatch(
          notificationPush({
            id: "startup-workspace-template-drift",
            type: "warning",
            message: "Workspace template differs. Open About for details and Recheck.",
            autoDismissMs: 10000,
          }),
        );
      },
      () => {
        // About retains the bounded error and explicit Recheck independently.
      },
    );
    return () => {
      active = false;
    };
  }, [root, dispatch]);
}
