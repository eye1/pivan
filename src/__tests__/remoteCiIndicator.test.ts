import { describe, expect, it } from "vitest";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";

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
  it.each([
    ["passed", { snapshot: snapshot(), inFlight: false, lastError: null }],
    [
      "active",
      { snapshot: snapshot({ active: 3, state: "pending" }), inFlight: false, lastError: null },
    ],
    [
      "merge-pending",
      {
        snapshot: snapshot({ mergePending: 1, state: "merge-pending" }),
        inFlight: false,
        lastError: null,
      },
    ],
    [
      "unavailable only",
      {
        snapshot: snapshot({ unavailable: 68, state: "unavailable" }),
        inFlight: false,
        lastError: null,
      },
    ],
    [
      "reported active/unavailable",
      {
        snapshot: snapshot({ active: 1, unavailable: 68, state: "unavailable" }),
        inFlight: true,
        lastError: null,
      },
    ],
    [
      "unavailable/merge-pending",
      {
        snapshot: snapshot({ unavailable: 68, mergePending: 1, state: "unavailable" }),
        inFlight: false,
        lastError: null,
      },
    ],
    ["in-flight unknown", { snapshot: null, inFlight: true, lastError: null }],
    ["unknown", { snapshot: null, inFlight: false, lastError: null }],
  ] as const)("hides routine remote CI %s state", (_label, input) => {
    const view = describeRemoteCiIndicator(input);

    expect(view.visible).toBe(false);
  });

  it("preserves hidden-state labels for callers while rendering policy hides them", () => {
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

  it("shows failed checks but retains unavailable evidence only in the hidden projection", () => {
    const failed = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 2, unavailable: 68, state: "failed" }),
      inFlight: false,
      lastError: null,
    });
    const unavailable = describeRemoteCiIndicator({
      snapshot: snapshot({ unavailable: 1, state: "unavailable" }),
      inFlight: false,
      lastError: null,
    });

    expect(failed.visible).toBe(true);
    expect(failed.label).toBe("☁ CI ! 2");
    expect(failed.label).not.toContain("Remote");
    expect(failed.tone).toBe("danger");
    expect(failed.ariaLabel).toContain("Remote CI hygiene");
    expect(unavailable.visible).toBe(false);
    expect(unavailable.label).toBe("☁ CI — 1");
    expect(unavailable.tone).toBe("unknown");
  });

  it("shows explicit monitor errors as danger even with unavailable evidence", () => {
    const lastError = describeRemoteCiIndicator({
      snapshot: snapshot({ unavailable: 68, error: "older snapshot error" }),
      inFlight: false,
      lastError: "gh auth unavailable",
    });
    const snapshotError = describeRemoteCiIndicator({
      snapshot: snapshot({ unavailable: 68, error: "snapshot parse failed" }),
      inFlight: false,
      lastError: null,
    });

    expect(lastError.visible).toBe(true);
    expect(lastError.label).toBe("☁ CI !");
    expect(lastError.tone).toBe("danger");
    expect(lastError.tooltip).not.toContain("older snapshot error");
    expect(lastError.tooltip).toContain("Error: gh auth unavailable");
    expect(lastError.ariaLabel).toContain("Error: gh auth unavailable");
    expect(snapshotError.visible).toBe(true);
    expect(snapshotError.label).toBe("☁ CI !");
    expect(snapshotError.tone).toBe("danger");
    expect(snapshotError.tooltip).toContain("Error: snapshot parse failed");
  });

  it("shows an explicit error without a snapshot", () => {
    const view = describeRemoteCiIndicator({
      snapshot: null,
      inFlight: true,
      lastError: "listener failed",
    });
    expect(view.visible).toBe(true);
    expect(view.label).toBe("☁ CI !");
    expect(view.tone).toBe("danger");
    expect(view.ariaLabel).toContain("Error: listener failed");
  });

  it("does not mutate or relabel unavailable evidence as success", () => {
    const input = snapshot({
      unavailable: 68,
      active: 1,
      state: "unavailable",
      summary: "1 active, 68 unavailable",
    });
    const before = structuredClone(input);
    const view = describeRemoteCiIndicator({ snapshot: input, inFlight: false, lastError: null });
    expect(view.visible).toBe(false);
    expect(view.label).not.toContain("✓");
    expect(view.summary).toBe(input.summary);
    expect(view.tooltip).toContain(input.checkedAt);
    expect(input).toEqual(before);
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
              path: "/workspace/epics/E0007-repohub-gui/T0692-remote-ci-indicator-cadence-tooltip/kanban.json",
              active: 1,
              failed: 0,
              unavailable: 0,
            },
            {
              path: "/workspace/epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene/kanban.json",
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

    expect(view.visible).toBe(true);
    expect(view.tooltip).toContain("Pending remote CI tasks:");
    expect(view.tooltip).toContain("- E0007/T0692 remote-ci-indicator-cadence-tooltip");
    expect(view.tooltip).toContain("Failed remote CI tasks:");
    expect(view.tooltip).toContain("- E0007/T0679 async-task-linked-remote-ci-hygiene");
    expect(view.tooltip).toContain("Unavailable remote CI tasks:");
  });

  it("caps large tooltip task lists", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        failed: 7,
        state: "failed",
        raw: {
          items: Array.from({ length: 7 }, (_item, index) => ({
            path: `/workspace/epics/E0007-repohub-gui/T69${index}-task-${index}/kanban.json`,
            failed: 1,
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
      snapshot: snapshot({ failed: 1, state: "failed", raw: { items: "not an array" } }),
      inFlight: false,
      lastError: null,
    });

    expect(view.tooltip).toContain("Changed task files: 1");
    expect(view.tooltip).not.toContain("Pending remote CI tasks:");
  });

  it("falls back to a bounded path label when task parsing fails", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        failed: 2,
        state: "failed",
        raw: {
          items: [
            { path: "/workspace/custom/task/kanban.json", failed: 1 },
            { path: null, failed: 1 },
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
