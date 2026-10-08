import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";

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
  it.each([
    ["passed", { snapshot: snapshot(), inFlight: false, lastError: null }],
    [
      "active",
      { snapshot: snapshot({ state: "pending", active: 2 }), inFlight: false, lastError: null },
    ],
    [
      "merge-pending",
      {
        snapshot: snapshot({ state: "merge-pending", mergePending: 1 }),
        inFlight: false,
        lastError: null,
      },
    ],
    [
      "unavailable",
      {
        snapshot: snapshot({ state: "unavailable", unavailable: 68 }),
        inFlight: false,
        lastError: null,
      },
    ],
    [
      "reported active/unavailable",
      {
        snapshot: snapshot({ state: "unavailable", active: 1, unavailable: 68 }),
        inFlight: true,
        lastError: null,
      },
    ],
    [
      "unavailable/merge-pending",
      {
        snapshot: snapshot({ state: "unavailable", mergePending: 1, unavailable: 68 }),
        inFlight: false,
        lastError: null,
      },
    ],
    ["in-flight unknown", { snapshot: null, inFlight: true, lastError: null }],
    ["unknown", { snapshot: null, inFlight: false, lastError: null }],
  ] as const)("renders nothing for routine remote CI %s state", (_label, props) => {
    render(<RemoteCiIndicator {...props} />);

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders failed remote CI label without a leading decorative dot", () => {
    render(
      <RemoteCiIndicator
        snapshot={snapshot({ state: "failed", failed: 1 })}
        inFlight={false}
        lastError={null}
      />,
    );

    const indicator = screen.getByRole("status");
    expect(indicator).toHaveTextContent("☁ CI ! 1");
    expect(indicator).toHaveClass("workspace-ci-indicator", "workspace-ci-indicator--remote");
    expect(indicator).toHaveClass("workspace-ci-indicator--danger");

    // No remote dot element present
    expect(indicator.querySelector(".workspace-ci-indicator-dot--remote")).toBeNull();
    expect(indicator.querySelector(".workspace-ci-indicator-dot")).toBeNull();
  });

  it("preserves accessible status semantics and tooltip for visible failures", () => {
    render(
      <RemoteCiIndicator
        snapshot={snapshot({
          state: "failed",
          failed: 2,
          summary: "Remote CI: 2 failed",
        })}
        inFlight={false}
        lastError={null}
      />,
    );

    const indicator = screen.getByRole("status");
    expect(indicator).toHaveAttribute("aria-label");
    expect(indicator.getAttribute("aria-label")).toContain("Remote CI hygiene");
    expect(indicator).not.toHaveAttribute("title");
    fireEvent.focus(indicator);
    const details = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(details?.textContent).toContain("Remote CI: 2 failed");
    expect(indicator).toHaveClass("workspace-ci-indicator--danger");
  });

  it("displays and copies identical failure-first details with accessible count and exact error", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      render(
        <RemoteCiIndicator
          snapshot={snapshot({
            active: 4,
            failed: 4,
            error: "old error",
            raw: {
              items: [
                {
                  path: "/workspace/epics/E0005-pivan/T1239-first/kanban.json",
                  active: 1,
                  failed: 1,
                },
                {
                  path: "/workspace/epics/E0005-pivan/T1249-second/kanban.json",
                  active: 2,
                  failed: 2,
                },
                {
                  path: "/workspace/epics/E0005-pivan/T1251-third/kanban.json",
                  active: 1,
                  failed: 1,
                },
              ],
            },
          })}
          inFlight={false}
          lastError="exact listener error"
        />,
      );
      const indicator = screen.getByRole("status");
      expect(indicator).toHaveTextContent("☁ CI ! 4");
      expect(indicator.getAttribute("aria-label")).toContain("Remote CI: 4 failed requests");
      expect(indicator.getAttribute("aria-label")).toContain("Error: exact listener error");
      fireEvent.focus(indicator);
      const lines = Array.from(
        document.querySelectorAll(".status-details-line"),
        (line) => line.textContent,
      );
      expect(lines.slice(0, 2)).toEqual([
        "Remote CI: 4 failed requests",
        "Error: exact listener error",
      ]);
      expect(lines).toContain("- E0005/T1249 second (2)");
      expect(lines).toContain("- E0005/T1251 third");
      expect(lines.join("\n")).not.toMatch(/old error|Pending remote|Changed task files|…and/);
      fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
      await act(async () => {});
      expect(writeText).toHaveBeenCalledExactlyOnceWith(lines.join("\n"));
      expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
      fireEvent.keyDown(indicator, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    }
  });

  it("hides unavailable state on recovery but shows explicit errors without a warning class", () => {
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

    expect(screen.queryByRole("status")).toBeNull();

    rerender(
      <RemoteCiIndicator
        snapshot={snapshot({ unavailable: 68 })}
        inFlight={false}
        lastError="gh unavailable"
      />,
    );

    const errorIndicator = screen.getByRole("status");
    expect(errorIndicator).toHaveClass("workspace-ci-indicator--danger");
    expect(errorIndicator).not.toHaveClass("workspace-ci-indicator--warning");
    expect(errorIndicator).toHaveTextContent("☁ CI !");
    fireEvent.click(errorIndicator);
    const errorDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(errorDetails?.textContent).toContain("Error: gh unavailable");
    expect(errorIndicator.getAttribute("aria-label")).toContain("Error: gh unavailable");
  });

  it.each([snapshot({ unavailable: 68, error: "snapshot failed" }), null])(
    "renders explicit errors with stale or absent snapshots",
    (value) => {
      render(
        <RemoteCiIndicator
          snapshot={value}
          inFlight={false}
          lastError={value ? null : "listener failed"}
        />,
      );
      const indicator = screen.getByRole("status");
      expect(indicator).toHaveTextContent("☁ CI !");
      expect(indicator).toHaveClass("workspace-ci-indicator--danger");
      expect(indicator).not.toHaveClass("workspace-ci-indicator--warning");
      expect(indicator.getAttribute("aria-label")).toContain(
        value ? "snapshot failed" : "listener failed",
      );
    },
  );
});
