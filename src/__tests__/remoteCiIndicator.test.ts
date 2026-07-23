import { describe, expect, it } from "vitest";
import { describeRemoteCiIndicator } from "../lib/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../types";

function snapshot(overrides: Partial<RemoteCiMonitorSnapshot> = {}): RemoteCiMonitorSnapshot {
  return {
    checkedAt: "2026-07-23T11:00:00Z",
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

describe("describeRemoteCiIndicator", () => {
  it("renders a compact remote label without the visible word Remote", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot(),
      inFlight: false,
      lastError: null,
    });

    expect(view.label).toBe("☁ CI ✓");
    expect(view.label).not.toContain("Remote");
    expect(view.tone).toBe("success");
    expect(view.ariaLabel).toContain("Remote CI hygiene");
  });

  it("preserves failed, unavailable, pending, in-flight, and unknown status labels", () => {
    expect(
      describeRemoteCiIndicator({
        snapshot: snapshot({ failed: 2, state: "failed" }),
        inFlight: false,
        lastError: null,
      }).label,
    ).toBe("☁ CI ! 2");
    expect(
      describeRemoteCiIndicator({
        snapshot: snapshot({ unavailable: 1, state: "unavailable" }),
        inFlight: false,
        lastError: null,
      }).label,
    ).toBe("☁ CI — 1");
    expect(
      describeRemoteCiIndicator({
        snapshot: snapshot({ mergePending: 1, state: "merge-pending" }),
        inFlight: false,
        lastError: null,
      }).label,
    ).toBe("Runner merge … 1");
    expect(
      describeRemoteCiIndicator({
        snapshot: snapshot({ active: 3, state: "pending" }),
        inFlight: false,
        lastError: null,
      }).label,
    ).toBe("☁ CI … 3");
    expect(
      describeRemoteCiIndicator({ snapshot: null, inFlight: true, lastError: null }).label,
    ).toBe("☁ CI …");
    expect(
      describeRemoteCiIndicator({ snapshot: null, inFlight: false, lastError: null }).label,
    ).toBe("☁ CI ?");
  });

  it("lists affected active, failed, and unavailable task references in the tooltip", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        active: 1,
        failed: 1,
        unavailable: 1,
        state: "failed",
        raw: {
          items: [
            {
              path: "/workspace/epics/E0007-repohub-gui/T692-remote-ci-indicator-cadence-tooltip/kanban.json",
              active: 1,
              failed: 0,
              unavailable: 0,
            },
            {
              path: "/workspace/epics/E0007-repohub-gui/T679-async-task-linked-remote-ci-hygiene/kanban.json",
              active: 0,
              failed: 1,
              unavailable: 1,
            },
          ],
        },
      }),
      inFlight: false,
      lastError: null,
    });

    expect(view.tooltip).toContain("Pending remote CI tasks:");
    expect(view.tooltip).toContain("- E0007/T692 remote-ci-indicator-cadence-tooltip");
    expect(view.tooltip).toContain("Failed remote CI tasks:");
    expect(view.tooltip).toContain("- E0007/T679 async-task-linked-remote-ci-hygiene");
    expect(view.tooltip).toContain("Unavailable remote CI tasks:");
  });

  it("caps large tooltip task lists", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        active: 7,
        state: "pending",
        raw: {
          items: Array.from({ length: 7 }, (_item, index) => ({
            path: `/workspace/epics/E0007-repohub-gui/T69${index}-task-${index}/kanban.json`,
            active: 1,
          })),
        },
      }),
      inFlight: false,
      lastError: null,
    });
    const lines = view.tooltip.split("\n");

    expect(lines.filter((line) => line.startsWith("- "))).toHaveLength(5);
    expect(lines[lines.length - 2]).toBe("…and 2 more");
  });

  it("fails closed for malformed raw payloads", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ raw: { items: "not an array" } }),
      inFlight: false,
      lastError: null,
    });

    expect(view.tooltip).toContain("Changed task files: 1");
    expect(view.tooltip).not.toContain("Pending remote CI tasks:");
  });

  it("falls back to a bounded path label when task parsing fails", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        active: 2,
        state: "pending",
        raw: {
          items: [
            { path: "/workspace/custom/task/kanban.json", active: 1 },
            { path: null, active: 1 },
          ],
        },
      }),
      inFlight: false,
      lastError: null,
    });

    expect(view.tooltip).toContain("- workspace/custom/task");
    expect(view.tooltip).toContain("- unknown task");
  });
});
