import { useEffect, useState } from "react";
import { getPivanWorktreeRootInfo } from "../../../services/workspace";

/** One capability read per mounted workspace, not per session/edit/render. */
export function useCockpitDiffRoot(workspaceRoot: string | null) {
  const [result, setResult] = useState<{ workspaceRoot: string; root: string | null } | null>(null);
  useEffect(() => {
    if (!workspaceRoot) return;
    const requestedWorkspaceRoot = workspaceRoot;
    let active = true;
    async function readRoot() {
      try {
        const { root } = await getPivanWorktreeRootInfo();
        if (active) setResult({ workspaceRoot: requestedWorkspaceRoot, root });
      } catch {
        if (active) setResult({ workspaceRoot: requestedWorkspaceRoot, root: null });
      }
    }
    void readRoot();
    return () => {
      active = false;
    };
  }, [workspaceRoot]);
  const current = result?.workspaceRoot === workspaceRoot ? result : null;
  return {
    root: current?.root ?? null,
    status: !workspaceRoot
      ? "unavailable"
      : !current
        ? "loading"
        : current.root
          ? "ready"
          : "unavailable",
  } as const;
}
