import { isCanonicalTaskDirectory } from "../../../lib/taskIdentity";
import type { ParsedTraceEntry } from "../../../shared/taskArtifacts";
import { parseFrictionEntries } from "./friction-parser";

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

export interface FrictionProposalFacts extends CockpitLaunchFacts {
  frictionPath: string | null;
  hasFriction: boolean;
  hasSourceTask: boolean;
}

export type FrictionProposalOrigin = CockpitLaunchOrigin &
  FrictionProposalFacts & { taskPath: string; frictionPath: string };

export function hasCockpitLaunchOrigin(facts: CockpitLaunchFacts): facts is CockpitLaunchOrigin {
  return Boolean(facts.workspaceRoot && facts.sourceSessionId && facts.cockpitId !== null);
}

export function hasFrictionProposalOrigin(
  facts: FrictionProposalFacts,
): facts is FrictionProposalOrigin {
  return hasCockpitLaunchOrigin(facts) && Boolean(facts.taskPath && facts.frictionPath);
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

export function frictionProposalDisabledReason(canOpen: boolean, facts: FrictionProposalFacts) {
  const { workspaceRoot, sourceSessionId, taskPath, hasSourceTask, frictionPath, hasFriction } =
    facts;
  if (!canOpen || !workspaceRoot)
    return "Load a workspace before opening a ticket-proposal session.";
  if (!sourceSessionId) return "Select a live AI source session before proposing a ticket.";
  if (
    !hasSourceTask ||
    !taskPath ||
    !isCanonicalTaskDirectory(taskPath.split("/").pop() ?? "") ||
    !taskPath.startsWith(`${workspaceRoot}/epics/`)
  )
    return "A current source task in the selected workspace is required.";
  if (frictionPath !== `${taskPath}/friction.md` || !hasFriction)
    return "Load the source task's friction.md before proposing a ticket.";
  return null;
}

export function matchFrictionProposalEntry(
  origin: FrictionProposalOrigin,
  selected: Pick<ParsedTraceEntry, "sourceIndex" | "heading" | "body">,
  current: CockpitLaunchFacts & { frictionPath: string | null },
  content: string | null,
) {
  if (!matchesCockpitLaunchOrigin(origin, current) || origin.frictionPath !== current.frictionPath)
    return null;
  const entry = parseFrictionEntries(content)[selected.sourceIndex];
  return entry?.heading === `### ${selected.heading}` && entry.body === selected.body
    ? entry
    : null;
}
