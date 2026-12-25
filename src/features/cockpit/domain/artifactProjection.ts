import {
  parseChecklistDocument,
  summarizeChecklistItems,
} from "../../../shared/documents/checklist-parser";
import { countUnprocessedFrictionEntries, parseFrictionEntries } from "./friction-parser";
import { makeTaskArtifactTab, type CockpitContentState } from "./taskCockpitShell";

type ArtifactText = { path: string | null; content: string | null };

function frictionContentState(path: string | null, entryCount: number): CockpitContentState {
  if (path === null) return "unknown";
  return entryCount > 0 ? "has-content" : "empty";
}

export function projectTaskArtifacts(input: {
  checklist: ArtifactText;
  trace: ArtifactText;
  friction: ArtifactText;
  plan: ArtifactText;
  techSpec: ArtifactText;
  review: ArtifactText;
}) {
  const { checklist, trace, friction, plan, techSpec, review } = input;
  const hasReadableTechSpec = techSpec.content !== null;
  const frictionEntries = parseFrictionEntries(friction.content);
  const unprocessedFrictionCount = countUnprocessedFrictionEntries(frictionEntries);
  const frictionTotal = frictionEntries.length;
  const frictionProcessed = frictionTotal - unprocessedFrictionCount;
  return {
    frictionBadge:
      frictionTotal > 0
        ? {
            label: `${frictionProcessed}/${frictionTotal}`,
            description: `${frictionProcessed} of ${frictionTotal} friction entries processed`,
          }
        : null,
    checklistProgress:
      checklist.content === null
        ? null
        : summarizeChecklistItems(parseChecklistDocument(checklist.content).phases),
    unprocessedFrictionCount,
    frictionContentState: frictionContentState(friction.path, frictionEntries.length),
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
    reviewTab: review.content?.trim()
      ? makeTaskArtifactTab("task-cockpit-review", review.path, review.content, "review.md")
      : null,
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
