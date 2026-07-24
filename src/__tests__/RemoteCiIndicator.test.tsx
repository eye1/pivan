import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RemoteCiIndicator } from "../components/RemoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../types";

function snapshot(overrides: Partial<RemoteCiMonitorSnapshot> = {}): RemoteCiMonitorSnapshot {
  return {
    checkedAt: "2026-07-24T12:00:00Z",
    workspaceRoot: "/workspace",
    state: "passed",
    summary: "Remote CI hygiene: 0 active, 1 resolved, 0 failed, 0 unavailable",
    active: 0,
    resolved: 1,
    failed: 0,
    unavailable: 0,
    mergePending: 0,
    changedTasks: 1,
    raw: null,
    error: null,
    ...overrides,
  };
}

describe("RemoteCiIndicator", () => {
  it("renders the remote CI label without a leading decorative dot", () => {
    render(<RemoteCiIndicator snapshot={snapshot()} inFlight={false} lastError={null} />);

    const indicator = screen.getByRole("status");
    expect(indicator).toHaveTextContent("☁ CI ✓");
    expect(indicator).toHaveClass("workspace-ci-indicator", "workspace-ci-indicator--remote");
    expect(indicator).toHaveClass("workspace-ci-indicator--success");

    // No remote dot element present
    expect(indicator.querySelector(".workspace-ci-indicator-dot--remote")).toBeNull();
    expect(indicator.querySelector(".workspace-ci-indicator-dot")).toBeNull();
  });

  it("preserves accessible status semantics and tooltip", () => {
    render(
      <RemoteCiIndicator
        snapshot={snapshot({
          state: "pending",
          active: 2,
          summary: "Remote CI: 2 active",
        })}
        inFlight={false}
        lastError={null}
      />,
    );

    const indicator = screen.getByRole("status");
    expect(indicator).toHaveAttribute("aria-label");
    expect(indicator.getAttribute("aria-label")).toContain("Remote CI hygiene");
    expect(indicator).toHaveAttribute("title");
    expect(indicator.getAttribute("title")).toContain("Remote CI: 2 active");
    expect(indicator).toHaveClass("workspace-ci-indicator--pending");
  });

  it("preserves failed and unavailable tone classes", () => {
    const { rerender } = render(
      <RemoteCiIndicator
        snapshot={snapshot({ state: "failed", failed: 1 })}
        inFlight={false}
        lastError={null}
      />,
    );

    expect(screen.getByRole("status")).toHaveClass("workspace-ci-indicator--danger");

    rerender(
      <RemoteCiIndicator
        snapshot={snapshot({ state: "unavailable", unavailable: 1 })}
        inFlight={false}
        lastError={null}
      />,
    );

    expect(screen.getByRole("status")).toHaveClass("workspace-ci-indicator--warning");
  });

  it("renders unknown tone when snapshot is null", () => {
    render(<RemoteCiIndicator snapshot={null} inFlight={false} lastError={null} />);

    const indicator = screen.getByRole("status");
    expect(indicator).toHaveClass("workspace-ci-indicator--unknown");
    expect(indicator).toHaveTextContent("☁ CI ?");
  });
});
