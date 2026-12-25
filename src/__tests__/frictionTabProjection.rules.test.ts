import { describe, expect, it } from "vitest";
import { projectTaskArtifacts } from "../features/cockpit/domain/artifactProjection";

const entry = (number: number, processed: boolean) =>
  `### 2026-01-01 10:0${number} — Entry ${number}\n${processed ? "- Processed: decided\n" : "- Finding: undecided\n"}`;

describe("Friction tab projection", () => {
  it.each([
    [entry(1, true), "1/1", "1 of 1 friction entries processed"],
    [entry(1, false), "0/1", "0 of 1 friction entries processed"],
    [entry(1, true) + entry(2, false), "1/2", "1 of 2 friction entries processed"],
    ["", null, null],
  ])("projects processed and total counts", (content, label, description) => {
    const absent = { path: null, content: null };
    const result = projectTaskArtifacts({
      checklist: absent,
      trace: absent,
      friction: { path: "/task/friction.md", content },
      plan: absent,
      techSpec: absent,
      review: absent,
    });
    expect(result.frictionBadge).toEqual(label === null ? null : { label, description });
    expect(result.frictionContentState).toBe(label === null ? "empty" : "has-content");
  });
});
