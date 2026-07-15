import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceCiIndicator } from "../components/WorkspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../types";

const { mockOpenUrl } = vi.hoisted(() => ({
  mockOpenUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockOpenUrl,
}));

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

describe("WorkspaceCiIndicator", () => {
  it("renders actionable local Check failures as a compact repair button", () => {
    const onRequestRepairSession = vi.fn();

    render(
      <WorkspaceCiIndicator
        record={localRecord()}
        onRequestRepairSession={onRequestRepairSession}
      />,
    );

    const button = screen.getByRole("button", {
      name: /local harness Check failed.*click to start local Check repair/i,
    });
    expect(button).toHaveTextContent("CI !");
    expect(button).toHaveClass("workspace-ci-indicator--danger");
    expect(button).toHaveClass("workspace-ci-indicator--repair");
    expect(button.getAttribute("title")).toContain("Click to start local Check repair.");
    expect(button.getAttribute("title")).toContain(
      "Category: actionable failure · local-check-failure",
    );

    fireEvent.click(button);

    expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
    expect(mockOpenUrl).not.toHaveBeenCalled();
  });

  it("keeps recoverable local Check warnings inert", () => {
    render(
      <WorkspaceCiIndicator
        record={localRecord({
          error:
            "WARN: /workspace/epics/E0007/T583/v1/kanban.json: active-task-lock-warning: owner=tester lane=Coding substate=Running",
        })}
        onRequestRepairSession={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByRole("status", { name: /active-task-lock-warning.*no navigation target/i }),
    ).toHaveTextContent("CI ⚠");
  });
});
