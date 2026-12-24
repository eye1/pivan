import { describe, expect, it } from "vitest";
import { shouldShowFrictionBadge } from "../features/kanban/model/frictionBadge";
import { makeTaskSummary } from "./factories/task";

describe("shouldShowFrictionBadge", () => {
  it.each(["🟡 In progress", "✅ Done", "❌ Cancelled"])(
    "shows unprocessed friction regardless of closure time (%s)",
    (statusText) => {
      const task = makeTaskSummary({ statusText, unprocessedFrictionCount: 1 });
      expect(shouldShowFrictionBadge(task)).toBe(true);
      expect(shouldShowFrictionBadge({ ...task, terminalAt: "2000-01-01T00:00:00Z" })).toBe(true);
    },
  );

  it.each([undefined, null, 0])(
    "hides a missing or empty count (%s)",
    (unprocessedFrictionCount) => {
      expect(shouldShowFrictionBadge(makeTaskSummary({ unprocessedFrictionCount }))).toBe(false);
    },
  );
});
