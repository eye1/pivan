import {
  parseChecklistDocument,
  summarizeChecklistItems,
} from "../../../shared/documents/checklist-parser";
import { parseTraceDocument } from "../../../shared/documents/trace-parser";
import { countFrictionEntries } from "./friction-parser";
import { makeTaskArtifactTab, type CockpitContentState } from "./taskCockpitShell";

type ArtifactText = { path: string | null; content: string | null };

function frictionContentState(path: string | null, entryCount: number): CockpitContentState {
  if (path === null) return "unknown";
  return entryCount > 0 ? "has-content" : "empty";
}

/** Read-only presentation projection; neither filesystem access nor root-state knowledge. */
export function projectTaskArtifacts(input: {
  checklist: ArtifactText;
  trace: ArtifactText;
  friction: ArtifactText;
  plan: ArtifactText;
  techSpec: ArtifactText;
}) {
  const { checklist, trace, friction, plan, techSpec } = input;
  const hasReadableTechSpec = techSpec.content !== null;
  const frictionEntryCount = countFrictionEntries(friction.content);
  return {
    checklistProgress:
      checklist.content === null
        ? null
        : summarizeChecklistItems(parseChecklistDocument(checklist.content).phases),
    frictionEntryCount,
    traceEntryCount: trace.content === null ? 0 : parseTraceDocument(trace.content).entries.length,
    // The artifact read publishes a path together with its outcome (content or null for a
    // missing/unreadable file), so a null path means the read has not completed yet.
    frictionContentState: frictionContentState(friction.path, frictionEntryCount),
    hasReadableTechSpec,
    checklistTab: makeTaskArtifactTab(
      "task-cockpit-checklist",
      checklist.path,
      checklist.content,
      "checklist.md",
    ),
    traceTab: makeTaskArtifactTab("task-cockpit-trace", trace.path, trace.content, "trace.md"),
    frictionTab: makeTaskArtifactTab(
      "task-cockpit-friction",
      friction.path,
      friction.content,
      "friction.md",
    ),
    planTab: makeTaskArtifactTab("task-cockpit-plan", plan.path, plan.content, "plan.md"),
    techSpecTab: hasReadableTechSpec
      ? makeTaskArtifactTab(
          "task-cockpit-tech-spec",
          techSpec.path,
          techSpec.content,
          "tech-spec.md",
        )
      : null,
  };
}
