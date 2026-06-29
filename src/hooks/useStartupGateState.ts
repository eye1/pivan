import { useState } from "react";

type StartupGateState = {
  workspaceRoot: string | null;
  ready: boolean;
  continuedAnyway: boolean;
};

export function useStartupGateState(workspaceRoot: string | null | undefined) {
  const currentRoot = workspaceRoot ?? null;
  const [state, setState] = useState<StartupGateState>({
    workspaceRoot: currentRoot,
    ready: false,
    continuedAnyway: false,
  });
  const rootMatches = state.workspaceRoot === currentRoot;

  return {
    ready: rootMatches ? state.ready : false,
    continuedAnyway: rootMatches ? state.continuedAnyway : false,
    markReady: () => setState({ workspaceRoot: currentRoot, ready: true, continuedAnyway: false }),
    continueAnyway: () =>
      setState({ workspaceRoot: currentRoot, ready: false, continuedAnyway: true }),
  };
}
