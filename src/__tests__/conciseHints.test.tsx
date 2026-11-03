import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { ResponseMeasurementIndicators } from "../features/session-interaction/ui/ResponseMeasurementIndicators";
import { CopyableStatusTooltip } from "../components/CopyableStatusTooltip";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { makeEpicSummary, makeTaskSummary } from "./factories/index";
import { measurementFixture } from "./factories/piResponseMeasurement";

afterEach(cleanup);

it("hides closed native help during DOM reconstruction and contains timing help intrinsic width", () => {
  const css = readFileSync("src/styles/50-task-cockpit.css", "utf8");
  expect(css).toMatch(
    /\.measurement-details:not\(\[open\]\) > \.measurement-details-content\s*\{\s*display: none;/,
  );
  expect(css).toMatch(/\.cockpit-timing > \.measurement-details\s*\{[^}]*contain: inline-size;/);
});

it("keeps measurement hints short with complete definitions behind deliberate help", () => {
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
  expect(screen.getByText("Cache hit").nextElementSibling).toHaveTextContent("60.0%");
  const help = screen.getByText("Measurement details").closest("details")!;
  expect(help.open).toBe(false);
  fireEvent.click(screen.getByText("Measurement details"));
  expect(help.open).toBe(true);
  expect(help).toHaveTextContent("cacheRead");
  expect(help).toHaveTextContent("zero input denominator");
  expect(help).toHaveTextContent("automated user messages count");
  const timingHelp = screen.getByText("Timing details").closest("details")!;
  fireEvent.click(screen.getByText("Timing details"));
  expect(timingHelp.open).toBe(true);
  expect(timingHelp).toHaveTextContent("Validated numeric checkpoints");
  expect(timingHelp).toHaveTextContent("unanswered");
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

it("opens status diagnostics only deliberately without stealing primary or checkbox actions", () => {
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
  fireEvent.focus(trigger);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger.title).toBe("Local checks need attention.");
  fireEvent.click(trigger);
  expect(action).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Local checks need attention. Details" }));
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
