import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { TaskSessionSection } from "../features/kanban/ui/TaskSessionSection";

it("exposes separate metric cells in reading order, with Total last", () => {
  render(
    <TaskSessionSection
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
        },
      }}
    />,
  );
  const [row, total] = within(screen.getByRole("list", { name: /Sessions by model/ })).getAllByRole(
    "listitem",
  );
  expect(Array.from(row.children, (cell) => cell.textContent)).toEqual([
    "Planning",
    "anthropic/claude-sonnet-5-6",
    "1 turn",
    "2 min",
    "$0.58",
  ]);
  expect(Array.from(total.children, (cell) => cell.textContent)).toEqual([
    "Total",
    "1 turn",
    "2 min",
    "$0.58",
  ]);
});
