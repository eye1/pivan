import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { TaskSessionSection } from "../features/kanban/ui/TaskSessionSection";

it("exposes each session in reading order with separate metric cells", () => {
  render(
    <TaskSessionSection
      showReviewed={false}
      result={{
        status: "ready",
        facts: {
          rows: [
            {
              kind: "planning",
              model: "anthropic/claude-sonnet-5-6",
              turns: 1,
              workingMs: 120000,
              timeIncomplete: false,
              knownCostUsd: 0.58,
              incomplete: false,
            },
          ],
          reviewed: "no",
          extraFixes: false,
        },
      }}
    />,
  );
  const row = within(screen.getByRole("list", { name: /Sessions by model/ })).getByRole("listitem");
  expect(row.textContent).toBe("Planning anthropic/claude-sonnet-5-6 1 turn 2 min $0.58");
  expect(row.children).toHaveLength(5);
});
