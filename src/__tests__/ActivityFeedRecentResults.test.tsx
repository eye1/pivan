import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { renderWithProviders } from "./test-utils";

const use = (id: string, name = "bash"): PiRpcActivityEntry => ({
  type: "tool-use",
  id,
  name,
  input: { command: `echo ${id}`, path: "example.ts" },
  ts: 1,
});
const result = (id: string, isError = false): PiRpcActivityEntry => ({
  type: "tool-result",
  toolUseId: id,
  content: `output ${id}`,
  isError,
  ts: 2,
});
const thinking = (id: number): PiRpcActivityEntry => ({
  type: "thinking",
  delta: `reasoning ${id}`,
  complete: true,
  ts: id,
});
const backlog = (count: number): PiRpcActivityEntry[] =>
  Array.from({ length: count }, (_, i) => ({
    type: "compact",
    id: `history-${i}`,
    originalType: "text",
    title: `History ${i}`,
    ts: 10 + i,
  }));

function feed(log: PiRpcActivityEntry[]) {
  const view = renderWithProviders(<ActivityFeed activityLog={log} isRunning />);
  return {
    ...view,
    update: (next: PiRpcActivityEntry[], running = true) =>
      view.rerender(<ActivityFeed activityLog={next} isRunning={running} />),
    rows: () =>
      Array.from(view.container.querySelectorAll<HTMLDetailsElement>("details.pi-tool-entry")),
  };
}
function toggle(row: HTMLDetailsElement, open: boolean) {
  row.open = open;
  fireEvent(row, new Event("toggle"));
}

describe("Session recent completed results", () => {
  it("characterizes thinking native toggles, idle rerenders, aging and remount", () => {
    const log = [thinking(1)];
    const view = feed(log);
    const row = () =>
      view.container.querySelector<HTMLDetailsElement>("details.pi-entry-thinking")!;
    expect(row().open).toBe(true);
    toggle(row(), false);
    view.update([...log], false);
    expect(row().open).toBe(false);
    view.update([...log, thinking(2), thinking(3), thinking(4)], false);
    expect(row().open).toBe(false);
    expect(view.container.textContent).not.toContain("reasoning 1");
    toggle(row(), true);
    expect(view.container.textContent).toContain("reasoning 1");
    view.update([...log, thinking(2), thinking(3), thinking(4)], false);
    expect(row().open).toBe(true);
    view.unmount();
    const reopened = feed(log);
    expect(
      reopened.container.querySelector<HTMLDetailsElement>("details.pi-entry-thinking")!.open,
    ).toBe(true);
  });

  it("keeps completed output through the next start/stream and idle, then advances on completion", () => {
    const view = feed([use("a")]);
    expect(view.rows()[0].open).toBe(true);
    const completed = [use("a"), result("a")];
    view.update(completed);
    expect(view.rows()[0].open).toBe(true);
    expect(view.container.textContent).toContain("output a");
    const streaming: PiRpcActivityEntry[] = [
      ...completed,
      use("b"),
      {
        type: "tool-output-streaming",
        toolUseId: "b",
        toolName: "bash",
        content: "working",
        ts: 3,
      },
    ];
    view.update(streaming);
    expect(view.rows()[0].open).toBe(true);
    view.update(streaming, false);
    expect(view.rows()[0].open).toBe(true);
    view.update([...streaming, result("b", true)]);
    expect(view.rows().map((row) => row.open)).toEqual([false, true]);
    expect(view.container.textContent).not.toContain("output a");
    expect(view.container.textContent).not.toContain("working");
    expect(view.rows()[1]).toHaveClass("pi-tool-error");
    expect(view.container.textContent).toContain("output b");
  });

  it.each(["read", "READ", "edit", "write", "questionnaire"])(
    "%s completion ages output without changing its own default",
    (name) => {
      const log = [use("a"), result("a")];
      const view = feed(log);
      view.update([...log, use("b", name)]);
      expect(view.rows()[0].open).toBe(true);
      view.update([...log, use("b", name), result("b")]);
      expect(view.rows()[0].open).toBe(false);
      if (name.toLowerCase() === "read") {
        expect(view.rows()).toHaveLength(1);
        expect(view.container.querySelector(".pi-read-row")).not.toBeNull();
        expect(view.getByRole("button", { name: "Open read file" })).toBeVisible();
        view.update([...log, use("b", name), result("b")], false);
        expect(view.container.querySelector(".pi-read-row details")).toBeNull();
      } else {
        expect(view.rows()[1].open).toBe(name === "questionnaire");
      }
      expect(view.container.textContent).not.toContain("output a");
    },
  );

  it("uses result arrival, not start order or timestamps, including unpaired completions", () => {
    const view = feed([use("a"), use("b", "search"), result("b"), result("a")]);
    expect(view.rows().map((row) => row.open)).toEqual([true, false]);
    view.update([use("a"), use("b", "search"), result("a"), result("b")]);
    expect(view.rows().map((row) => row.open)).toEqual([false, true]);
    view.update([use("a"), use("b", "search"), result("a"), result("b"), result("unknown")]);
    expect(view.rows()[1].open).toBe(false);
  });

  it("bounds the displayed row at 40 without hydrating compact history", () => {
    const hydrate = vi.fn();
    const log = [use("a"), result("a")];
    const view = renderWithProviders(
      <ActivityFeed
        activityLog={[...log, ...backlog(39)]}
        isRunning={false}
        onHydrateCompactEntry={hydrate}
      />,
    );
    const row = () => view.container.querySelector<HTMLDetailsElement>("details.pi-tool-bash")!;
    expect(row().open).toBe(true);
    view.rerender(
      <ActivityFeed
        activityLog={[...log, ...backlog(40)]}
        isRunning={false}
        onHydrateCompactEntry={hydrate}
      />,
    );
    expect(row().open).toBe(false);
    expect(view.container.textContent).not.toContain("output a");
    expect(hydrate).not.toHaveBeenCalled();
    toggle(row(), true);
    expect(view.container.textContent).toContain("output a");
  });

  it("matches thinking manual choice, aging, idle and reopened-history conventions", () => {
    const log = [use("a"), result("a")];
    const view = feed(log);
    toggle(view.rows()[0], false);
    view.update([...log], false);
    expect(view.rows()[0].open).toBe(false);
    toggle(view.rows()[0], true);
    view.update([...log, use("b"), result("b")], false);
    expect(view.rows()[0].open).toBe(false);
    expect(view.container.textContent).not.toContain("output a");
    toggle(view.rows()[0], true);
    view.update([...log, use("b"), result("b")], false);
    expect(view.rows()[0].open).toBe(true);
    toggle(view.rows()[0], false);
    expect(view.container.textContent).not.toContain("output a");
    view.unmount();
    const reopened = feed(log);
    expect(reopened.rows()[0].open).toBe(true);
  });
});
