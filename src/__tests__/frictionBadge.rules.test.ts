import { describe, expect, it } from "vitest";
import { shouldShowFrictionBadge } from "../features/kanban/model/frictionBadge";
import { makeTaskSummary } from "./factories/task";

const now = Date.parse("2026-12-09T12:00:00Z");
const cutoff = Date.parse("2026-12-06T12:00:00Z");

describe("shouldShowFrictionBadge", () => {
  it("shows open tasks with entries without needing a terminal timestamp", () => {
    expect(shouldShowFrictionBadge(makeTaskSummary({ frictionEntryCount: 1 }), now)).toBe(true);
  });

  it.each([undefined, null, 0])("hides a missing or empty count (%s)", (frictionEntryCount) => {
    expect(shouldShowFrictionBadge(makeTaskSummary({ frictionEntryCount }), now)).toBe(false);
  });

  it.each(["✅ Done", "❌ Cancelled"])(
    "limits %s tasks to the inclusive 72-hour window",
    (statusText) => {
      const task = makeTaskSummary({ statusText, frictionEntryCount: 2 });
      expect(shouldShowFrictionBadge(task, now)).toBe(false);
      expect(shouldShowFrictionBadge({ ...task, terminalAt: "invalid" }, now)).toBe(false);
      expect(
        shouldShowFrictionBadge({ ...task, terminalAt: new Date(cutoff - 1).toISOString() }, now),
      ).toBe(false);
      expect(
        shouldShowFrictionBadge({ ...task, terminalAt: new Date(cutoff).toISOString() }, now),
      ).toBe(true);
      expect(
        shouldShowFrictionBadge({ ...task, terminalAt: new Date(cutoff + 1).toISOString() }, now),
      ).toBe(true);
    },
  );
});
