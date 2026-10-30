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
  it("projects settled renamed CI without hiding an unrelated failure or monitor error", () => {
    const path = "/fixture/epics/E0011-family-adventure-books/T0010-incident/kanban.json";
    const remaining = snapshot({
      active: 1,
      failed: 1,
      resolved: 1,
      state: "failed",
      raw: {
        items: [
          {
            path,
            active: 1,
            failed: 1,
            resolved: 1,
            requestDiagnostics: [
              {
                requestId: "unrelated-workflow-failure",
                category: "executable-failure",
                reason: "Unrelated failure remains actionable",
              },
            ],
          },
        ],
      },
    });
    const view = describeRemoteCiIndicator({
      snapshot: remaining,
      inFlight: false,
      lastError: null,
    });
    expect(view.visible).toBe(true);
    expect(view.label).toBe("☁ CI ! 1");
    expect(view.tooltip).toContain("Unrelated failure remains actionable");
    expect(view.tooltip).not.toContain("historical cancellation");
    const settled = snapshot({ raw: { items: [{ path, active: 0, failed: 0, resolved: 1 }] } });
    expect(
      describeRemoteCiIndicator({ snapshot: settled, inFlight: false, lastError: null }).visible,
    ).toBe(false);
    expect(
      describeRemoteCiIndicator({
        snapshot: settled,
        inFlight: false,
        lastError: "provider parse failed",
      }).tooltip,
    ).toContain("provider parse failed");
  });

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
    expect(failed.label).toBe("☁ CI !");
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

  it("lists only failed task references before truthful mixed-state context", () => {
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
    expect(view.tooltip.split("\n")[0]).toBe("Remote CI: 1 task with unresolved CI alarms");
    expect(view.tooltip).toContain("Failed requests: 1");
    expect(view.tooltip).not.toContain("Pending remote CI tasks:");
    expect(view.tooltip).not.toContain("- E0007/T0692");
    expect(view.tooltip).toContain("Unresolved remote CI tasks:");
    expect(view.tooltip).toContain("- E0007/T0679 async-task-linked-remote-ci-hygiene");
    expect(view.tooltip).not.toContain("Unavailable remote CI tasks:");
    expect(view.tooltip).toContain("Monitoring: 1 unresolved request (includes failed requests)");
    expect(view.tooltip).toContain("Unavailable requests: 1");
    expect(view.tooltip.indexOf("Unresolved remote CI tasks:")).toBeLessThan(
      view.tooltip.indexOf("Monitoring:"),
    );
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
    expect(view.tooltip).toContain("…and 2 more unresolved tasks");
  });

  it("fails closed for malformed raw payloads", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 1, state: "failed", raw: { items: "not an array" } }),
      inFlight: false,
      lastError: null,
    });

    expect(view.label).toBe("☁ CI !");
    expect(view.tooltip).toContain("Remote CI: unresolved CI alarms (task count unavailable)");
    expect(view.tooltip).toContain("Failed requests: 1");
    expect(view.tooltip).not.toContain("Changed task files:");
    expect(view.tooltip).not.toContain("Pending remote CI tasks:");
  });

  it("shows the reported four failed requests across all three tasks without pending rows", () => {
    const input = snapshot({
      active: 4,
      failed: 4,
      resolved: 0,
      changedTasks: 0,
      state: "failed",
      checkedAt: "2026-10-08T15:24:31Z",
      raw: {
        items: [
          {
            path: "/workspace/epics/E0005-pivan/T1239-prevent-background-webkit-ui-termination/kanban.json",
            active: 1,
            failed: 1,
          },
          {
            path: "/workspace/epics/E0005-pivan/T1249-bound-ci-dependency-downloads/kanban.json",
            active: 2,
            failed: 2,
          },
          {
            path: "/workspace/epics/E0005-pivan/T1251-resume-search-session-run-ids/kanban.json",
            active: 1,
            failed: 1,
          },
        ],
      },
    });
    const before = structuredClone(input);
    const view = describeRemoteCiIndicator({ snapshot: input, inFlight: false, lastError: null });
    expect(view.label).toBe("☁ CI ! 3");
    expect(view.tooltip.split("\n")[0]).toBe("Remote CI: 3 tasks with unresolved CI alarms");
    expect(view.tooltip).toContain("Failed requests: 4");
    expect(view.tooltip.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- E0005/T1239 prevent-background-webkit-ui-termination — classification unavailable",
      "- E0005/T1249 bound-ci-dependency-downloads (2 failed requests) — classification unavailable",
      "- E0005/T1251 resume-search-session-run-ids — classification unavailable",
    ]);
    expect(view.tooltip).not.toMatch(/Pending remote|…and|Changed task files|0 resolved/);
    expect(view.tooltip).toContain("Monitoring: 4 unresolved requests (includes failed requests)");
    expect(view.tooltip).toContain(`Checked: ${input.checkedAt}`);
    expect(view.ariaLabel).toContain("Remote CI: 3 tasks with unresolved CI alarms");
    expect(input).toEqual(before);
  });

  it("reserves all five rows for failures even after many active and merge-pending items", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        active: 20,
        failed: 9,
        unavailable: 2,
        mergePending: 8,
        raw: {
          items: [
            ...Array.from({ length: 8 }, (_, index) => ({
              path: `/workspace/T20${index}-pending/kanban.json`,
              active: 1,
              mergePending: 1,
              unavailable: 1,
            })),
            ...Array.from({ length: 7 }, (_, index) => ({
              path: `/workspace/epics/E0005-pivan/T200${index}-failed-${index}/kanban.json`,
              active: index === 0 ? 3 : 1,
              failed: index === 0 ? 3 : 1,
            })),
          ],
        },
      }),
      inFlight: false,
      lastError: "latest error",
    });
    const lines = view.tooltip.split("\n");
    expect(view.label).toBe("☁ CI ! 7");
    expect(lines.slice(0, 2)).toEqual([
      "Remote CI: 7 tasks with unresolved CI alarms",
      "Error: latest error",
    ]);
    expect(lines.filter((line) => line.startsWith("- "))).toHaveLength(5);
    expect(view.tooltip).toContain("- E0005/T2000 failed-0 (3 failed requests)");
    expect(view.tooltip).toContain("…and 2 more unresolved tasks");
    expect(view.tooltip).not.toContain("pending/kanban");
    expect(view.tooltip).not.toContain("Pending remote CI tasks:");
    expect(view.tooltip).not.toContain("Runner-owned merge pending tasks:");
    expect(view.tooltip).toContain("Monitoring: 20 unresolved requests (includes failed requests)");
    expect(view.tooltip).toContain("Runner merge pending: 8");
    expect(view.tooltip).toContain("Unavailable requests: 2");
  });

  it.each([
    null,
    [],
    { items: null },
    {
      items: [
        null,
        [],
        "bad",
        { failed: "1" },
        { failed: -1 },
        { failed: NaN },
        { failed: Infinity },
      ],
    },
  ])("keeps aggregate failures visible without fabricating malformed detail rows (%j)", (raw) => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 2, raw }),
      inFlight: false,
      lastError: null,
    });
    expect(view.visible).toBe(true);
    expect(view.label).toBe("☁ CI !");
    expect(view.tooltip).toContain("Remote CI: unresolved CI alarms (task count unavailable)");
    expect(view.tooltip).toContain("Failed requests: 2");
    expect(view.tooltip).not.toContain("Unresolved remote CI tasks:");
    expect(view.tooltip).not.toContain("Changed task files:");
    expect(view.tooltip).not.toContain("0 failed");
  });

  it("counts the screenshot's one task with three requests without mutating evidence", () => {
    const input = snapshot({
      failed: 3,
      active: 3,
      raw: { items: [{ path: "/workspace/epics/E0005-pivan/T1258-scope/kanban.json", failed: 3 }] },
    });
    const before = structuredClone(input);
    const view = describeRemoteCiIndicator({ snapshot: input, inFlight: false, lastError: null });
    expect(view.label).toBe("☁ CI ! 1");
    expect(view.tooltip.split("\n")[0]).toBe("Remote CI: 1 task with unresolved CI alarms");
    expect(view.ariaLabel).toContain("Remote CI: 1 task with unresolved CI alarms");
    expect(view.tooltip).toContain("Failed requests: 3");
    expect(view.tooltip).toContain("- E0005/T1258 scope (3 failed requests)");
    expect(input).toEqual(before);
  });

  it("deduplicates normalized full paths, not display labels or equal task IDs", () => {
    const paths = [
      "/workspace/epics/E0005-pivan/T1258-scope/kanban.json",
      "\\\\workspace\\\\epics\\\\E0005-pivan\\\\T1258-scope",
      "/workspace/epics/E0006-other/T1258-scope/kanban.json",
      "/other/epics/E0005-pivan/T1258-scope/kanban.json",
    ];
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 4, raw: { items: paths.map((path) => ({ path, failed: 1 })) } }),
      inFlight: false,
      lastError: null,
    });
    expect(view.label).toBe("☁ CI ! 3");
    expect(view.tooltip.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- E0005/T1258 scope (2 failed requests) — classification unavailable",
      "- E0006/T1258 scope — classification unavailable",
      "- E0005/T1258 scope — classification unavailable",
    ]);
  });

  it("counts unique overflow across the full array before truncating rows", () => {
    const items = Array.from({ length: 7 }, (_, index) => ({
      path: `/workspace/epics/E0005-pivan/T200${index}-failed/kanban.json`,
      failed: 1,
    }));
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 9, raw: { items: [items[0], ...items, items[6]] } }),
      inFlight: false,
      lastError: null,
    });
    expect(view.label).toBe("☁ CI ! 7");
    expect(view.tooltip.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(5);
    expect(view.tooltip).toContain("…and 2 more unresolved tasks");
    expect(view.tooltip).toContain("Failed requests: 9");
  });

  it.each(
    [
      [{ path: "/workspace/T1234-task", failed: 1 }],
      [{ path: "/workspace/T1234-task", failed: 3 }],
      [{ path: "   ", failed: 2 }],
      [{ path: null, failed: 2 }],
      [{ path: "unknown task", failed: 2 }],
      [{ path: "/workspace/T1234-task", failed: 2 }, { failed: "1" }],
      [{ path: "/workspace/T1234-task", failed: 2 }, null],
      ...[null, NaN, Infinity, -1, "2", 0.5].map((failed) => [
        { path: "/workspace/T1234-task", failed },
      ]),
    ].map((items) => ({ items })),
  )("uses no numeric task count for incomplete or invalid detail (%j)", ({ items }) => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ failed: 2, raw: { items } }),
      inFlight: false,
      lastError: null,
    });
    expect(view.visible).toBe(true);
    expect(view.tone).toBe("danger");
    expect(view.label).toBe("☁ CI !");
    expect(view.ariaLabel).toContain("task count unavailable");
    expect(view.tooltip).toContain("Failed requests: 2");
  });

  it("retains identifiable rows without claiming a total from partial evidence", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({
        failed: 4,
        raw: {
          items: [{ path: "/workspace/epics/E0005-pivan/T1258-scope", failed: 3 }, { failed: 1 }],
        },
      }),
      inFlight: false,
      lastError: null,
    });
    expect(view.label).toBe("☁ CI !");
    expect(view.tooltip).toContain("task count unavailable");
    expect(view.tooltip).toContain("- E0005/T1258 scope (3 failed requests)");
    expect(view.tooltip).toContain("Failed requests: 4");
  });

  it("does not invent failures from contradictory raw rows when the aggregate is zero", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ raw: { items: [{ path: "/workspace/T1234-task", failed: 3 }] } }),
      inFlight: false,
      lastError: "monitor failed",
    });
    expect(view.label).toBe("☁ CI !");
    expect(view.tooltip).not.toContain("Unresolved remote CI tasks:");
    expect(view.tooltip).not.toContain("Failed requests:");
    expect(view.tooltip.split("\n")[0]).toBe("Remote CI monitoring error");
  });

  it("leads monitor-only errors with an explanation and preserves the exact selected error", () => {
    const view = describeRemoteCiIndicator({
      snapshot: snapshot({ error: "obsolete", active: 2 }),
      inFlight: false,
      lastError: "listener failed",
    });
    expect(view.tooltip.split("\n").slice(0, 2)).toEqual([
      "Remote CI monitoring error",
      "Error: listener failed",
    ]);
    expect(view.tooltip).not.toContain("obsolete");
    expect(view.ariaLabel).toContain("Remote CI monitoring error");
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
    expect(view.tooltip).not.toContain("- unknown task");
    expect(view.label).toBe("☁ CI !");
  });
});
