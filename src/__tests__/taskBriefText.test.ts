import { describe, expect, it } from "vitest";
import { deriveTaskBrief } from "../features/kanban/model/kanbanBoard";
import { cleanBriefText } from "../shared/documents/task-brief-text";
import { makeTaskSummary } from "./factories/index";

const t0495Goal =
  "Activity Heart rate, Elevation profile and Speed charts stop drawing a fake line through paused stretches. The line breaks, and the gap is shaded and labelled Paused.\n\nOperator evidence (local-only, expires with evidence retention): [paused activity charts](../../../scratch.noindex/E0007/T0495/evidence/input-images/01-paused-activity-charts.png).";
const outcome =
  "Activity Heart rate, Elevation profile and Speed charts stop drawing a fake line through paused stretches. The line breaks, and the gap is shaded and labelled Paused.";

describe("cleanBriefText", () => {
  it("drops a local evidence-link sentence and keeps the outcome sentences", () => {
    expect(cleanBriefText(t0495Goal)).toBe(outcome.replace(/\n+/g, " "));
  });

  it.each([
    "See [the spec](tech-spec.md).",
    "Evidence: [shot](artifacts/E0005/T1/a.png).",
    "Evidence: [shot](scratch.noindex/E0005/T1/input-images/a.png).",
  ])("drops the sentence for local target %s", (sentence) => {
    expect(cleanBriefText(`Operators see the result. ${sentence}`)).toBe(
      "Operators see the result.",
    );
  });

  it("shows other links as their label only", () => {
    expect(cleanBriefText("Follows the [release notes](https://example.com/rn) wording.")).toBe(
      "Follows the release notes wording.",
    );
    expect(cleanBriefText("Jump to [Phase 2](#phase-2) now.")).toBe("Jump to Phase 2 now.");
  });

  it("returns link-free text unchanged and can empty an evidence-only text", () => {
    expect(cleanBriefText("Plain  text\nwith breaks.")).toBe("Plain  text\nwith breaks.");
    expect(cleanBriefText("Evidence: [shot](../a.png).")).toBe("");
  });
});

describe("task brief cleaning", () => {
  it("shows only the outcome sentences for an evidence-link Goal and keeps raw sources", () => {
    const briefSources = {
      goalText: t0495Goal,
      notesText: null,
      planGoalText: null,
      planSummaryText: null,
    };
    const task = makeTaskSummary({ goalText: t0495Goal, briefSources });
    expect(deriveTaskBrief(task, null)).toBe(outcome.replace(/\n+/g, " "));
    expect(task.briefSources?.goalText).toBe(t0495Goal);
  });

  it("falls through to the next candidate when the Goal is only an evidence link", () => {
    const task = makeTaskSummary({
      goalText: "Evidence: [shot](../a.png).",
      notesText: "Notes explain what operators will see afterwards.",
    });
    expect(deriveTaskBrief(task, null)).toBe("Notes explain what operators will see afterwards.");
  });
});
