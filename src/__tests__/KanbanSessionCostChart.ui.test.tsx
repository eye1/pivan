import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { KanbanSessionCostChart } from "../features/kanban/ui/KanbanSessionCostChart";
import { deriveKanbanVelocity } from "../features/kanban/model/kanbanVelocity";
import type { SessionCostSnapshot } from "../shared/sessionCost";

const native = vi.hoisted(() => ({
  read: vi.fn(),
  changed: null as ((snapshot: SessionCostSnapshot) => void) | null,
  done: null as (() => void) | null,
  setOption: vi.fn(),
}));

vi.mock("echarts/core", () => ({
  init: () => ({ setOption: native.setOption, resize: vi.fn(), dispose: vi.fn() }),
}));
vi.mock("../services/sessionCost", () => ({
  readDailySessionCost: native.read,
  subscribeSessionCost: (handle: (snapshot: SessionCostSnapshot) => void) => {
    native.changed = handle;
    return Promise.resolve(() => undefined);
  },
}));
vi.mock("../services/piRpcEvents", () => ({
  onPiRpcDone: (handle: () => void) => {
    native.done = handle;
    return Promise.resolve(() => undefined);
  },
}));

function snapshot(fields: Partial<SessionCostSnapshot> = {}): SessionCostSnapshot {
  return {
    revision: 1,
    days: [
      {
        date: "2026-07-20",
        type: "review",
        model: "p/opus",
        epicId: null,
        knownCostUsd: 12.34,
        incomplete: false,
      },
    ],
    updating: false,
    completeFrom: null,
    readingModels: false,
    failedFiles: 0,
    error: null,
    ...fields,
  };
}

async function open(first: SessionCostSnapshot) {
  native.read.mockResolvedValue(first);
  const velocity = deriveKanbanVelocity(null, "daily", new Date(2026, 6, 21, 12, 0));
  render(<KanbanSessionCostChart workspaceRoot="/work" velocity={velocity} epics={[]} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

const status = () => document.querySelector(".kanban-cost-states")?.textContent;

describe("KanbanSessionCostChart", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    native.read.mockReset();
    native.setOption.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("says nothing is ready while the first fill has no days", async () => {
    await open(snapshot({ days: [], updating: true }));
    expect(status()).toBe("No costs ready yet.");
  });

  it("shows an unfinished fill and unreadable sessions without hovering", async () => {
    await open(snapshot({ updating: true, completeFrom: "2026-07-03", failedFiles: 3 }));
    expect(status()).toContain("Adding older days. Complete from");
    expect(status()).toContain("3 sessions could not be read.");
    expect(screen.getByText("Total $12.34")).toBeVisible();
  });

  it("names an empty period and an unavailable cost", async () => {
    await open(snapshot({ days: [] }));
    expect(status()).toBe("No session cost in this period.");
    act(() => native.changed?.(snapshot({ revision: 2, days: [], error: "disk full" })));
    expect(status()).toBe("Costs unavailable: disk full");
  });

  it("switches to models without reading again and keeps the total", async () => {
    await open(snapshot({ readingModels: true }));
    const models = screen.getByRole("button", { name: "Model" });
    expect(models).toHaveAttribute("aria-pressed", "false");
    expect(status()).toBe("");
    act(() => models.click());
    expect(models).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Cost by model" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Models" })).toHaveTextContent("opus$12.34");
    expect(screen.getByText("Total $12.34")).toBeVisible();
    expect(status()).toBe("Still reading older sessions for their models.");
    act(() => screen.getByRole("button", { name: "Epic" }).click());
    expect(screen.getByRole("heading", { name: "Cost by epic" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Epics" })).toHaveTextContent("No epic$12.34");
    expect(screen.getByRole("img", { name: "Cost by epic chart" })).toBeVisible();
    expect(status()).toBe("");
    expect(native.read).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on a bucket while figures change", async () => {
    await open(snapshot());
    const bucket = screen.getByRole("button", { name: /July 20, 2026|20 July 2026/ });
    bucket.focus();
    act(() =>
      native.changed?.(
        snapshot({
          revision: 2,
          days: [
            {
              date: "2026-07-20",
              type: "review",
              model: "p/opus",
              epicId: null,
              knownCostUsd: 20,
              incomplete: false,
            },
          ],
        }),
      ),
    );
    expect(bucket).toHaveFocus();
    expect(bucket).toHaveTextContent("Review $20.00");
  });

  it("asks again after a Pi reply and redraws only for new figures", async () => {
    await open(snapshot());
    expect(native.setOption).toHaveBeenCalledTimes(1);
    act(() => native.changed?.(snapshot({ revision: 2, updating: true })));
    expect(native.setOption).toHaveBeenCalledTimes(1);
    act(() => {
      native.done?.();
      native.done?.();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(native.read).toHaveBeenCalledTimes(2);
    act(() =>
      native.changed?.(
        snapshot({
          revision: 3,
          days: [
            {
              date: "2026-07-21",
              type: "duty",
              model: null,
              epicId: null,
              knownCostUsd: 1,
              incomplete: false,
            },
          ],
        }),
      ),
    );
    expect(native.setOption).toHaveBeenLastCalledWith(expect.anything(), {
      replaceMerge: ["series"],
    });
  });
});
