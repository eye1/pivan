import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import { openIndicatorDetails } from "./test-utils";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";

function item(epic: number, categories: string[]) {
  return {
    path: `/ws/epics/E000${epic}-epic/T1460-fixture/kanban.json`,
    failed: categories.length,
    requestDiagnostics: categories.map((category, index) => ({
      requestId: `request-${index}`,
      category,
      reason: "Original/replacement cancellation applicability unavailable",
      runUrl: "https://github.com/example/repo/actions/runs/100",
    })),
  };
}
function snapshot(items: unknown[], failed: number): RemoteCiMonitorSnapshot {
  return {
    checkedAt: "2026-10-30T12:00:00Z",
    workspaceRoot: "/ws",
    state: "failed",
    summary: "Retained raw aggregate",
    active: failed + 2,
    resolved: 0,
    failed,
    unavailable: 3,
    mergePending: 1,
    changedTasks: 0,
    error: null,
    raw: { items },
  };
}
function view(input: RemoteCiMonitorSnapshot) {
  return describeRemoteCiIndicator({ snapshot: input, inFlight: false, lastError: null });
}

describe("recovered CI alarm diagnostics", () => {
  it("distinguishes historical cancellation from actual executable failures within and across tasks", () => {
    const input = snapshot(
      [
        item(1, ["historical-cancellation"]),
        item(2, ["historical-cancellation", "executable-failure"]),
        item(3, ["unknown"]),
      ],
      4,
    );
    const before = structuredClone(input);
    const result = view(input);
    expect(result.label).toBe("☁ CI ! 3");
    expect(result.tooltip).toContain("3 tasks with unresolved CI alarms");
    expect(result.tooltip).toContain("1 historical cancellation; reconciliation unresolved");
    expect(result.tooltip).toContain("1 executable failure");
    expect(result.tooltip).toContain("1 unclassified; proof unavailable");
    const rows = result.tooltip.split("\n").filter((line) => line.startsWith("- "));
    expect(rows[0]).toContain("E0002/T1460");
    expect(result.tooltip).toContain("Unavailable requests: 3 (may overlap retained alarms)");
    expect(result.tooltip).toContain("6 unresolved requests (includes failed requests)");
    expect(result.tooltip).not.toMatch(/with failed CI|running workflows/);
    expect(result.ariaLabel).toBe(`Remote CI hygiene. ${result.tooltip}`);
    expect(input).toEqual(before);
  });

  it.each([
    undefined,
    null,
    "malformed",
    [],
    [{ requestId: "id", category: "future" }],
    [
      { requestId: "id", category: "historical-cancellation" },
      { requestId: "id", category: "historical-cancellation" },
    ],
  ])(
    "retains a generic alarm for incomplete or malformed categories (%j)",
    (requestDiagnostics) => {
      const result = view(snapshot([{ ...item(1, ["unknown"]), requestDiagnostics }], 1));
      expect(result.visible).toBe(true);
      expect(result.tone).toBe("danger");
      expect(result.tooltip).toContain("classification unavailable");
      expect(result.tooltip).not.toContain("1 historical cancellation");
    },
  );

  it("does not hide a known executable failure when another diagnostic is malformed", () => {
    const task = item(1, ["executable-failure", "future"]);
    const result = view(snapshot([task], 2));
    expect(result.tooltip).toContain("executable failure observed; classification incomplete");
    expect(result.tooltip).not.toContain("2 executable failures");
  });

  it("keeps five task rows, prioritizes actual failures and retains full distinct-task count", () => {
    const tasks = Array.from({ length: 7 }, (_, index) =>
      item(index + 1, [index === 6 ? "executable-failure" : "historical-cancellation"]),
    );
    const result = view(snapshot(tasks, 7));
    expect(result.label).toBe("☁ CI ! 7");
    const rows = result.tooltip.split("\n").filter((line) => line.startsWith("- "));
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain("E0007/T1460");
    expect(result.tooltip).toContain("…and 2 more unresolved tasks");
  });

  it("renders, announces and copies the same historical context with exact monitor-error priority", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      render(
        <RemoteCiIndicator
          snapshot={snapshot([item(1, ["historical-cancellation"])], 1)}
          inFlight={false}
          lastError="exact listener error"
        />,
      );
      const status = screen.getByRole("status");
      fireEvent.focus(status);
      expect(screen.queryByRole("dialog")).toBeNull();
      openIndicatorDetails(status);
      const lines = Array.from(
        document.querySelectorAll(".status-details-line"),
        (line) => line.textContent,
      );
      expect(lines[1]).toBe("Error: exact listener error");
      expect(lines.join("\n")).toContain("historical cancellation; reconciliation unresolved");
      expect(lines.join("\n")).toContain("https://github.com/example/repo/actions/runs/100");
      expect(status.getAttribute("aria-label")).toBe(`Remote CI hygiene. ${lines.join("\n")}`);
      fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
      await act(async () => {});
      expect(writeText).toHaveBeenCalledExactlyOnceWith(lines.join("\n"));
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    }
  });
});
