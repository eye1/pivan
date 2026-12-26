export interface CockpitLaunchFacts {
  workspaceRoot: string | null;
  sourceSessionId: string | null;
  cockpitId: number | null;
  taskPath: string | null;
  rawSessionPath: string | null;
  registered: boolean;
  hasRpcSession: boolean;
}

export type CockpitLaunchOrigin = CockpitLaunchFacts & {
  workspaceRoot: string;
  sourceSessionId: string;
  cockpitId: number;
};

export function hasCockpitLaunchOrigin(facts: CockpitLaunchFacts): facts is CockpitLaunchOrigin {
  return Boolean(facts.workspaceRoot && facts.sourceSessionId && facts.cockpitId !== null);
}

export function matchesCockpitLaunchOrigin(
  origin: CockpitLaunchOrigin,
  current: CockpitLaunchFacts,
): boolean {
  return (
    current.workspaceRoot === origin.workspaceRoot &&
    current.cockpitId === origin.cockpitId &&
    current.sourceSessionId === origin.sourceSessionId &&
    current.registered &&
    current.hasRpcSession &&
    current.taskPath === origin.taskPath &&
    current.rawSessionPath === origin.rawSessionPath
  );
}

export function widgetAnalysisDisabledReason(canOpen: boolean, facts: CockpitLaunchFacts) {
  if (!canOpen || !facts.workspaceRoot)
    return "Load a workspace before opening an analysis session.";
  if (!facts.registered || !facts.hasRpcSession) return "Select an available source session.";
  return null;
}
