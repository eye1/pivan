import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { ResponseMeasurementIndicators } from "../features/session-interaction/ui/ResponseMeasurementIndicators";
import { CopyableStatusTooltip } from "../components/CopyableStatusTooltip";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { makeEpicSummary, makeTaskSummary } from "./factories/index";
import { measurementFixture } from "./factories/piResponseMeasurement";

afterEach(cleanup);

it("hides retained response-chip help during DOM reconstruction without reserving timing help layout", () => {
  const css = readFileSync("src/styles/50-task-cockpit.css", "utf8");
  expect(css).toMatch(
    /\.measurement-details:not\(\[open\]\) > \.measurement-details-content\s*\{\s*display: none;/,
  );
  expect(css).not.toContain(".cockpit-timing > .measurement-details");
});

it("keeps measurement values and short hints without replacement explanatory help", () => {
  render(
    <CockpitCallStatistics
      compactionCount={2}
      userMessageCount={4}
      usage={{ input: 100, cacheRead: 300, cacheWrite: 100 }}
    />,
  );
  for (const row of document.querySelectorAll<HTMLElement>(
    ".cockpit-call-statistics-values > div, .cockpit-timing-legend > div",
  )) {
    expect(row.title.length).toBeLessThan(100);
    expect(row.title).not.toContain("\n");
  }
  const output = screen.getByText("Output").parentElement!;
  expect(output.title).toContain("Estimated speed of measurable streamed text and tool arguments");
  expect(output.title).toContain("— when unavailable");
  expect(output.title).toContain("some excluded");
  expect(output.title).not.toContain("Model stream");
  expect(output).toHaveAccessibleDescription(/Observed delivery, not provider compute/);
  act(() => output.focus());
  expect(output).toHaveFocus();
  expect(screen.getByText("Cache hit").nextElementSibling).toHaveTextContent("60.0%");
  expect(screen.getByText("Compactions").nextElementSibling).toHaveTextContent("2");
  expect(screen.getByText("Operator replies").nextElementSibling).toHaveTextContent("3");
  expect(screen.getByText("Total").nextElementSibling).toHaveTextContent("—");
  expect(screen.queryByText("Measurement details")).toBeNull();
  expect(screen.queryByText("Timing details")).toBeNull();
  expect(document.querySelector("details, summary, button")).toBeNull();
  expect(
    document.querySelector(
      ".cockpit-call-statistics-metrics [role=tooltip], .cockpit-timing [role=tooltip]",
    ),
  ).toBeNull();
  expect(document.body).not.toHaveTextContent("cacheRead");
  expect(document.body).not.toHaveTextContent("Validated numeric checkpoints");
  expect(document.body).not.toHaveTextContent("automated user messages count");
});

it("never puts untrusted packet prose or paths into a card hover", () => {
  for (const text of [
    "",
    "😀".repeat(500),
    "Goal\nNext action\n/Users/private/session.jsonl",
    "Not started",
  ]) {
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [makeTaskSummary({ slug: text, goalText: text, notesText: text })],
      }),
    ]);
    expect(card.tooltip).toMatch(/^Open .+ details\.$/);
    expect(card.tooltip.length).toBeLessThan(90);
    expect(card.tooltip).not.toMatch(/[\r\n]|\/Users\//);
  }
});

it("restores status focus details without changing unrelated concise hints or primary actions", () => {
  const action = vi.fn();
  render(
    <CopyableStatusTooltip
      hint="Local checks need attention."
      tooltip={"Full evidence\n" + "diagnostic".repeat(200)}
    >
      <button type="button" onClick={action}>
        Repair
      </button>
    </CopyableStatusTooltip>,
  );
  const trigger = screen.getByRole("button", { name: "Repair" });
  fireEvent.mouseEnter(trigger);
  act(() => trigger.focus());
  expect(screen.getByRole("dialog")).toHaveTextContent("Full evidence");
  expect(trigger).toHaveFocus();
  expect(trigger).not.toHaveAttribute("title");
  expect(document.querySelector(".status-details-toggle")).toBeNull();
  expect(action).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  expect(action).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog")).toHaveTextContent("Full evidence");
  expect(action).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("bounds response hints while retaining live versus final and execution identity in explicit details", () => {
  render(
    <ResponseMeasurementIndicators
      observation={{ receivedAt: Date.now(), measurement: measurementFixture() }}
      execution={{ name: "tool".repeat(300), toolId: "id".repeat(500), startedAt: Date.now() }}
    />,
  );
  for (const summary of document.querySelectorAll<HTMLElement>(
    ".pi-response-measurements summary",
  )) {
    expect(summary.title.length).toBeLessThan(100);
    expect(summary.closest("details")?.open).toBe(false);
    fireEvent.click(summary);
    expect(summary.closest("details")?.open).toBe(true);
  }
  const disclosures = document.querySelectorAll<HTMLDetailsElement>(
    ".pi-response-measurements details",
  );
  expect(new Set(Array.from(disclosures, (item) => item.name)).size).toBe(1);
  expect(disclosures[0].name).not.toBe("");
  expect(document.querySelector(".pi-response-measurements")).toHaveTextContent("id".repeat(500));
  expect(document.querySelector("[aria-live]")).toBeNull();
});
