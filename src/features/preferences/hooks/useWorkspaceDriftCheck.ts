import { useEffect, useRef, useState } from "react";
import { checkWorkspaceTemplateDrift } from "../../../services/workspace";
import type { WorkspaceTemplateDriftReport } from "../../../shared/onboarding";

type DriftState =
  | { status: "not-checked" | "checking" }
  | { status: "checked"; report: WorkspaceTemplateDriftReport }
  | { status: "unavailable"; error: string };

// Single About-surface lifetime. No persistence, startup fan-out or workspace writes.
export function useWorkspaceDriftCheck(root: string | null) {
  const [state, setState] = useState<DriftState>({ status: "not-checked" });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const request = ++generation.current;
    if (!root) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Enter checking when the root/request lifetime starts, before native completion; generation guards retain stale-result safety.
    setState({ status: "checking" });
    void checkWorkspaceTemplateDrift(root)
      .then((report) => {
        if (request !== generation.current) return;
        if (report.workspaceRoot !== root || report.checkedRequiredFileCount <= 0) {
          throw new Error("Workspace template result does not match the selected workspace");
        }
        setState({ status: "checked", report });
      })
      .catch((error: unknown) => {
        if (request !== generation.current) return;
        setState({
          status: "unavailable",
          error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        });
      });
    return () => {
      generation.current += 1;
    };
  }, [root, revision]);

  function recheck() {
    generation.current += 1;
    setState({ status: "checking" });
    setRevision((value) => value + 1);
  }

  return { state, recheck };
}
