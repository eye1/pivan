import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openIndicatorDetails } from "./test-utils";
import { WorkspaceCiIndicator } from "../features/monitoring/ui/WorkspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../shared/monitoring";
import { describeWorkspaceCiIndicator } from "../features/monitoring/domain/workspaceCiIndicator";

const { mockOpenUrl } = vi.hoisted(() => ({
  mockOpenUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockOpenUrl,
}));

const WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS = 60_000;

function localRecord(overrides: Partial<WorkspaceCiMonitorRecord> = {}): WorkspaceCiMonitorRecord {
  return {
    source: "local-harness",
    repository: null,
    branch: "selected workspace",
    state: "failed",
    summary: "Local harness checks failed: Harness validation",
    checkedAt: "2026-07-07T10:16:00Z",
    runId: null,
    runName: "Local harness checks",
    runUrl: null,
    headSha: null,
    failingChecks: [
      {
        name: "Harness validation",
        status: "completed",
        conclusion: "failure",
        detailsUrl: null,
      },
    ],
    pendingChecks: [],
    error: "INDEX audit failed",
    ...overrides,
  };
}

function advanceWorkspaceCiDelay(milliseconds = WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

describe("WorkspaceCiIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockOpenUrl.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each([
    ["passed", { state: "passed", summary: "Local harness check passed" }],
    ["pending", { state: "pending", summary: "Local harness checks running" }],
    ["unknown", { state: "unknown", summary: "Local harness check status unknown" }],
    ["missing", null],
  ])("renders nothing for routine local Check %s state", (_label, overrides) => {
    render(
      <WorkspaceCiIndicator
        record={
          overrides === null ? null : localRecord(overrides as Partial<WorkspaceCiMonitorRecord>)
        }
        onRequestRepairSession={vi.fn()}
      />,
    );

    advanceWorkspaceCiDelay();

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("delays actionable local Check failures before rendering the repair button", () => {
    const onRequestRepairSession = vi.fn();

    render(
      <WorkspaceCiIndicator
        record={localRecord()}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );

    expect(screen.queryByRole("button", { name: /local harness Check failed/i })).toBeNull();

    advanceWorkspaceCiDelay(WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS - 1);
    expect(screen.queryByRole("button", { name: /local harness Check failed/i })).toBeNull();

    advanceWorkspaceCiDelay(1);

    const button = screen.getByRole("button", {
      name: /local harness Check failed.*click to open repair session/i,
    });
    expect(button).toHaveTextContent("CI !");
    expect(button).toHaveClass("workspace-ci-indicator--danger");
    expect(button).toHaveClass("workspace-ci-indicator--repair");
    expect(button.getAttribute("aria-label")).toContain("Click to open repair session.");
    fireEvent.mouseEnter(button);
    advanceWorkspaceCiDelay(999);
    expect(screen.queryByRole("dialog")).toBeNull();
    advanceWorkspaceCiDelay(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    openIndicatorDetails(button);
    const repairDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(repairDetails?.textContent).toContain(
      "Category: actionable failure · local-check-failure",
    );

    expect(onRequestRepairSession).not.toHaveBeenCalled();
    fireEvent.click(button);

    expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
    expect(mockOpenUrl).not.toHaveBeenCalled();
  });

  it.each(["failed", "unavailable"] as const)(
    "explains badge-only repair outside collapsed details for actionable local %s diagnostics",
    (state) => {
      const onRequestRepairSession = vi.fn();
      render(
        <WorkspaceCiIndicator
          record={localRecord({ state })}
          onRequestRepairSession={onRequestRepairSession}
        />,
      );
      advanceWorkspaceCiDelay();
      const badge = screen.getByRole("button", { name: /click to open repair session/i });
      fireEvent.focus(badge);
      expect(screen.queryByRole("dialog")).toBeNull();
      openIndicatorDetails(badge);
      expect(onRequestRepairSession).not.toHaveBeenCalled();
      expect(screen.getByText("Click to open repair session.")).toBeVisible();
      expect(screen.getByText("Technical details").closest("details")?.open).toBe(false);
      expect(screen.queryByRole("button", { name: "Start repair session…" })).toBeNull();
      expect(screen.getByRole("button", { name: "Copy details" })).toBeVisible();
      fireEvent.click(badge);
      expect(onRequestRepairSession).toHaveBeenCalledOnce();
      expect(mockOpenUrl).not.toHaveBeenCalled();
    },
  );

  it("removes the repair hint and styling when the repair callback is absent or removed", () => {
    const { rerender } = render(
      <WorkspaceCiIndicator record={localRecord()} onRequestRepairSession={vi.fn()} />,
    );
    advanceWorkspaceCiDelay();
    openIndicatorDetails(screen.getByRole("button", { name: /click to open repair session/i }));
    expect(screen.getByText("Click to open repair session.")).toBeVisible();
    rerender(<WorkspaceCiIndicator record={localRecord()} />);
    const passive = screen.getByRole("status");
    fireEvent.focus(passive);
    expect(passive).not.toHaveClass("workspace-ci-indicator--repair");
    expect(passive).not.toHaveAccessibleName(/repair/i);
    expect(screen.queryByText("Click to open repair session.")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start repair session…" })).toBeNull();
  });

  it("suppresses transient failures that clear before the delay elapses and resets the timer", () => {
    const onRequestRepairSession = vi.fn();
    const { rerender } = render(
      <WorkspaceCiIndicator
        record={localRecord()}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );

    advanceWorkspaceCiDelay(30_000);
    rerender(
      <WorkspaceCiIndicator
        record={localRecord({
          state: "passed",
          summary: "Local harness check passed",
          error: null,
        })}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );
    advanceWorkspaceCiDelay(WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS);

    expect(screen.queryByRole("button", { name: /local harness Check failed/i })).toBeNull();

    rerender(
      <WorkspaceCiIndicator
        record={localRecord({ error: "Fresh local harness failure" })}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );
    advanceWorkspaceCiDelay(WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS - 1);
    expect(screen.queryByRole("button", { name: /local harness Check failed/i })).toBeNull();

    advanceWorkspaceCiDelay(1);
    expect(screen.getByRole("button", { name: /local harness Check failed/i })).toHaveTextContent(
      "CI !",
    );
  });

  it("hides immediately when a visible local Check problem clears", () => {
    const { rerender } = render(
      <WorkspaceCiIndicator record={localRecord()} onRequestRepairSession={vi.fn()} />,
    );

    advanceWorkspaceCiDelay();
    expect(screen.getByRole("button", { name: /local harness Check failed/i })).toHaveTextContent(
      "CI !",
    );

    rerender(
      <WorkspaceCiIndicator
        record={localRecord({
          state: "passed",
          summary: "Local harness check passed",
          error: null,
        })}
        onRequestRepairSession={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /local harness Check failed/i })).toBeNull();
    expect(screen.queryByRole("status", { name: /Local harness Check passed/i })).toBeNull();
  });

  it("does not restart the pending minute when actionable problem details change", () => {
    const { rerender } = render(
      <WorkspaceCiIndicator record={localRecord({ error: "First failure" })} />,
    );

    advanceWorkspaceCiDelay(30_000);
    rerender(
      <WorkspaceCiIndicator
        record={localRecord({
          state: "unavailable",
          summary: "Local harness checks unavailable",
          error: "Required local check script is missing: pivan-harness validate-harness",
        })}
      />,
    );
    advanceWorkspaceCiDelay(30_000);

    const status = screen.getByRole("status", { name: /Local harness Check unavailable/i });
    expect(status).toHaveTextContent("CI —");
    expect(status).toHaveClass("workspace-ci-indicator--warning");
    openIndicatorDetails(status);
    const unavailableDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(unavailableDetails?.textContent).toContain("Required local check script is missing");
  });

  it("renders mixed generated-progress and root-layout failures as a repair button after the delay", () => {
    const onRequestRepairSession = vi.fn();

    render(
      <WorkspaceCiIndicator
        record={localRecord({
          error: [
            "Repairing generated progress summaries before strict harness validation...",
            "ERROR: /workspace/epics/E0007/INDEX.md: canonical task table not found",
          ].join("\n"),
        })}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );

    advanceWorkspaceCiDelay();

    const button = screen.getByRole("button", {
      name: /local harness Check failed.*click to open repair session/i,
    });
    expect(button).toHaveTextContent("CI !");
    expect(button).toHaveClass("workspace-ci-indicator--danger");
    openIndicatorDetails(button);
    const skewDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(skewDetails?.textContent).toContain(
      "Category: actionable failure · local-check-root-layout-runtime-skew",
    );

    fireEvent.click(button);

    expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
  });

  it("renders the actionable failure line in the local Check repair details surface", () => {
    render(
      <WorkspaceCiIndicator
        record={localRecord({
          error: [
            "Harness validation exited with 1: ✅ INDEX.md audit clean",
            "ERROR: epics/E0005-pivan/T0123/kanban.json: Expecting ',' delimiter",
          ].join("\n"),
        })}
        onRequestRepairSession={vi.fn()}
      />,
    );

    advanceWorkspaceCiDelay();

    const button = screen.getByRole("button", {
      name: /local harness Check failed.*click to open repair session/i,
    });
    openIndicatorDetails(button);
    const diagnosticDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(diagnosticDetails?.textContent).toContain(
      "ERROR: epics/E0005-pivan/T0123/kanban.json: Expecting ',' delimiter",
    );
    expect(diagnosticDetails?.textContent).toContain("Diagnostic: Harness validation exited");
  });

  it("collapses technical evidence by default and copies the current exact payload in either state without repairing", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const repair = vi.fn();
    const record = localRecord({
      error: [
        "warnings: 5",
        ...[1394, 1404, 1411, 1412, 1413].map((id) => `WARN: stale Done lock T${id}`),
        `ERROR: epics/E0007-trainer/T0186-task/kanban.json: unsafe active task lock at /${"long-path/".repeat(40)}.lock: status=🔴 Blocked, runState=failed`,
      ].join("\n"),
    });
    const { rerender } = render(
      <WorkspaceCiIndicator record={record} onRequestRepairSession={repair} />,
    );
    advanceWorkspaceCiDelay();
    const trigger = screen.getByRole("button", { name: /click to open repair session/i });
    act(() => trigger.focus());
    expect(screen.queryByRole("dialog")).toBeNull();
    openIndicatorDetails(trigger);
    const disclosure = screen.getByText("Technical details");
    const details = disclosure.closest("details")!;
    expect(details.open).toBe(false);
    expect(describeWorkspaceCiIndicator(record).tooltip).not.toMatch(/WARN:|warnings:/);
    expect(document.querySelector(".local-check-technical-text")?.textContent).not.toMatch(
      /WARN:|warnings:/,
    );
    expect(
      screen.getByText("E0007/T0186 — Task lock remains on a blocked task (run failed)."),
    ).toBeVisible();
    expect(document.querySelector(".local-check-technical-text")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith(describeWorkspaceCiIndicator(record).tooltip);
    act(() => disclosure.focus());
    expect(disclosure).toHaveFocus();
    fireEvent.click(disclosure);
    expect(details.open).toBe(true);
    expect(document.querySelector(".local-check-technical-text")).toBeVisible();
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(disclosure);
    advanceWorkspaceCiDelay(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith(describeWorkspaceCiIndicator(record).tooltip);
    const fresh = localRecord({
      error: "WARN: fresh hidden warning\nwarnings: 1\nERROR: New diagnostic",
      checkedAt: "2026-09-20T10:00:00Z",
    });
    rerender(<WorkspaceCiIndicator record={fresh} onRequestRepairSession={repair} />);
    expect(document.querySelector(".local-check-technical-text")?.textContent).toBe(
      describeWorkspaceCiIndicator(fresh).tooltip,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copied" }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith(describeWorkspaceCiIndicator(fresh).tooltip);
    expect(writeText.mock.lastCall?.[0]).toContain("ERROR: New diagnostic");
    expect(writeText.mock.lastCall?.[0]).not.toMatch(/WARN:|warnings:|T0186/);
    expect(record.error).toContain("WARN: stale Done lock T1394");
    expect(fresh.error).toContain("WARN: fresh hidden warning");
    fireEvent.click(disclosure);
    expect(details.open).toBe(false);
    fireEvent.keyDown(disclosure, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(repair).not.toHaveBeenCalled();
    expect(mockOpenUrl).not.toHaveBeenCalled();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("suppresses recoverable local Check warnings from the toolbar", () => {
    render(
      <WorkspaceCiIndicator
        record={localRecord({
          error:
            "WARN: /workspace/epics/E0007/T0583/kanban.json: active-task-lock-warning: owner=tester lane=Implementation substate=Running",
        })}
        onRequestRepairSession={vi.fn()}
      />,
    );

    advanceWorkspaceCiDelay();

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("CI ⚠")).toBeNull();
  });

  it("opens repository Actions for visible harness/control failures after the delay", () => {
    render(
      <WorkspaceCiIndicator
        record={localRecord({
          source: "harness-control",
          repository: "OWNER/pivan-workspace",
          branch: "main",
          state: "failed",
          summary: "Harness/control CI failed: Harness Guardrails",
          error: "guardrail failed",
        })}
      />,
    );

    expect(screen.queryByRole("button", { name: /Open repository Actions/i })).toBeNull();

    advanceWorkspaceCiDelay();

    const button = screen.getByRole("button", { name: /Open repository Actions/i });
    expect(button).toHaveTextContent("CI !");
    fireEvent.focus(button);
    expect(screen.queryByRole("button", { name: "Start repair session…" })).toBeNull();
    fireEvent.click(button);

    expect(mockOpenUrl).toHaveBeenCalledWith("https://github.com/OWNER/pivan-workspace/actions");
  });
});
