import {
  parseChecklistDocument,
  summarizeChecklistItems,
} from "../../../shared/documents/checklist-parser";
import { countFrictionEntries } from "./friction-parser";
import { makeTaskArtifactTab } from "./taskCockpitShell";

type ArtifactText = { path: string | null; content: string | null };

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
  return {
    checklistProgress:
      checklist.content === null
        ? null
        : summarizeChecklistItems(parseChecklistDocument(checklist.content).phases),
    frictionEntryCount: countFrictionEntries(friction.content),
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
