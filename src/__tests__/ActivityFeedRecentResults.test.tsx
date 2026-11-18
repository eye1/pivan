import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { renderWithProviders } from "./test-utils";

const use = (id: string, name = "bash"): PiRpcActivityEntry => ({
  type: "tool-use",
  id,
  name,
  input:
    name === "edit"
      ? { path: "example.ts", oldText: `old ${id}`, newText: `output ${id}` }
      : name === "write"
        ? { path: "example.ts", content: `output ${id}` }
        : { command: `echo ${id}`, path: "example.ts" },
  ts: 1,
});
const result = (id: string, isError = false, name = "bash"): PiRpcActivityEntry => ({
  type: "tool-result",
  toolUseId: id,
  content: `output ${id}`,
  isError,
  diffPayload:
    name === "edit" || name === "write"
      ? { before: `old ${id}`, after: `output ${id}`, source: "pi-rpc", hunks: [] }
      : undefined,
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
  it("alternates thinking and results, completing the same live thinking entry", () => {
    const log = [use("a"), result("a")];
    const live: PiRpcActivityEntry = { type: "thinking", delta: "new reasoning", ts: 3 };
    const view = feed(log);
    const thoughts = () =>
      Array.from(view.container.querySelectorAll<HTMLDetailsElement>("details.pi-entry-thinking"));
    view.update([...log, live]);
    expect(view.rows()[0].open).toBe(true);
    expect(thoughts()[0].open).toBe(true);
    view.update([...log, { ...live, complete: true }]);
    expect(view.rows()[0].open).toBe(false);
    expect(view.rows()[0].querySelector(".pi-tool-body")).toBeNull();
    expect(thoughts()[0].open).toBe(true);
    const completed = [...log, { ...live, complete: true }, use("b"), result("b", true)];
    view.update(completed);
    expect(thoughts()[0].open).toBe(false);
    expect(thoughts()[0].querySelector(".pi-entry-body")).toBeNull();
    expect(view.rows()[1].open).toBe(true);
    view.update([...completed, thinking(6)]);
    expect(view.rows()[1].open).toBe(false);
    expect(thoughts().map((row) => row.open)).toEqual([false, true]);
    view.update([...completed, thinking(6), thinking(7)]);
    expect(thoughts().map((row) => row.open)).toEqual([false, false, true]);
  });

  it.each(["tool", "thinking"])(
    "empties the %s slot on first text, not every delta, and permits later completions",
    (kind) => {
      const log = kind === "tool" ? [use("a"), result("a")] : [thinking(1)];
      const view = feed(log);
      const row = () =>
        view.container.querySelector<HTMLDetailsElement>(
          kind === "tool" ? "details.pi-tool-entry" : "details.pi-entry-thinking",
        )!;
      const empty: PiRpcActivityEntry = { type: "text", delta: "", ts: 3 };
      view.update([...log, empty]);
      expect(row().open).toBe(true);
      view.update([...log, { ...empty, delta: "First answer" }]);
      expect(row().open).toBe(false);
      expect(row().querySelector(".pi-entry-body")).toBeNull();
      toggle(row(), true);
      const answered = [...log, { ...empty, delta: "First answer, more tokens" }];
      view.update(answered);
      expect(row().open).toBe(true);
      view.update(answered, false);
      expect(row().open).toBe(true);
      view.unmount();
      const remount = feed(answered);
      expect(
        remount.container.querySelector<HTMLDetailsElement>(
          kind === "tool" ? "details.pi-tool-entry" : "details.pi-entry-thinking",
        )!.open,
      ).toBe(false);
      remount.update([...answered, use("later"), result("later")]);
      expect(remount.rows().at(-1)!.open).toBe(true);
    },
  );

  it("ignores hidden thinking but excluded/unpaired completions empty a thinking slot", () => {
    const log = [use("a"), result("a"), thinking(3)];
    const view = renderWithProviders(<ActivityFeed activityLog={log} isRunning hideThinking />);
    expect(view.container.querySelector<HTMLDetailsElement>("details.pi-tool-entry")!.open).toBe(
      true,
    );
    expect(view.container.querySelector(".pi-entry-thinking")).toBeNull();
    view.rerender(<ActivityFeed activityLog={log} isRunning />);
    expect(view.container.querySelector<HTMLDetailsElement>("details.pi-tool-entry")!.open).toBe(
      false,
    );
    expect(
      view.container.querySelector<HTMLDetailsElement>("details.pi-entry-thinking")!.open,
    ).toBe(true);
    for (const extra of [
      [use("read", "READ"), result("read")],
      [use("q", "questionnaire"), result("q")],
      [result("unknown")],
    ]) {
      view.rerender(<ActivityFeed activityLog={[...log, ...extra]} isRunning />);
      expect(
        view.container.querySelector<HTMLDetailsElement>("details.pi-entry-thinking")!.open,
      ).toBe(false);
    }
  });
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

  it.each(["bash", "edit", "write"])(
    "keeps %s output through live thinking, start/stream and idle until completion",
    (name) => {
      const view = feed([use("a", name)]);
      expect(view.rows()[0].open).toBe(name === "bash");
      const completed = [use("a", name), result("a", false, name)];
      view.update(completed);
      expect(view.rows()[0].open).toBe(true);
      expect(
        view
          .rows()[0]
          .querySelector(name === "bash" ? ".pi-bash-result" : "[data-testid='pi-static-diff']"),
      ).toHaveTextContent("output a");
      const streaming: PiRpcActivityEntry[] = [
        ...completed,
        { type: "thinking", delta: "Live reasoning", ts: 3 },
        use("b", name),
        {
          type: "tool-output-streaming",
          toolUseId: "b",
          toolName: name,
          content: "working",
          ts: 3,
        },
      ];
      view.update(streaming);
      expect(view.rows()[0].open).toBe(true);
      view.update(streaming, false);
      // Settled legacy thinking is now completed activity, even without complete metadata.
      expect(view.rows()[0].open).toBe(false);
      view.update([...streaming, result("b", true, name)]);
      expect(view.rows().map((row) => row.open)).toEqual([false, true]);
      expect(view.rows()[0].querySelector(".pi-tool-body")).toBeNull();
      expect(view.container.textContent).not.toContain("working");
      expect(view.rows()[1]).toHaveClass("pi-tool-error");
      expect(view.container.textContent).toContain("output b");
    },
  );

  it.each([
    ["edit", "read"],
    ["edit", "READ"],
    ["edit", "questionnaire"],
    ["write", "read"],
    ["write", "READ"],
    ["write", "questionnaire"],
  ])("ages %s on excluded %s completion without retaining its preview", (name, nextName) => {
    const log = [use("a", name), result("a", false, name)];
    const view = feed(log);
    view.update([...log, use("b", nextName)]);
    expect(view.rows()[0].open).toBe(true);
    view.update([...log, use("b", nextName), result("b")]);
    expect(view.rows()[0].open).toBe(false);
    expect(view.rows()[0].querySelector(".pi-tool-body")).toBeNull();
    if (nextName.toLowerCase() === "read") {
      expect(view.rows()).toHaveLength(1);
      expect(view.container.querySelector(".pi-read-row")).not.toBeNull();
      expect(view.getByRole("button", { name: "Open read file" })).toBeVisible();
      expect(view.container.querySelector(".pi-read-row details")).toBeNull();
    } else {
      expect(view.rows()[1].open).toBe(true);
    }
  });

  it.each(["read", "READ", "questionnaire"])(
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

  it.each(["bash", "edit", "write"])(
    "uses %s result arrival, not start order or timestamps, including unpaired completions",
    (name) => {
      const starts = [use("a", name), use("b", name)];
      const view = feed([...starts, result("b", false, name), result("a", false, name)]);
      expect(view.rows().map((row) => row.open)).toEqual([true, false]);
      const completed = [...starts, result("a", false, name), result("b", false, name)];
      view.update(completed);
      expect(view.rows().map((row) => row.open)).toEqual([false, true]);
      view.update([...completed, result("unknown", true)]);
      expect(view.rows()[1].open).toBe(false);
      expect(view.rows()[1].querySelector(".pi-tool-body")).toBeNull();
    },
  );

  it.each(["bash", "edit", "write"])(
    "bounds %s at 40 without hydrating compact history",
    (name) => {
      const hydrate = vi.fn();
      const log = [use("a", name), result("a", false, name)];
      const view = renderWithProviders(
        <ActivityFeed
          activityLog={[...log, ...backlog(39)]}
          isRunning={false}
          onHydrateCompactEntry={hydrate}
        />,
      );
      const row = () => view.container.querySelector<HTMLDetailsElement>("details.pi-tool-entry")!;
      expect(row().open).toBe(true);
      view.rerender(
        <ActivityFeed
          activityLog={[...log, ...backlog(40)]}
          isRunning={false}
          onHydrateCompactEntry={hydrate}
        />,
      );
      expect(row().open).toBe(false);
      expect(row().querySelector(".pi-tool-body")).toBeNull();
      expect(hydrate).not.toHaveBeenCalled();
      toggle(row(), true);
      expect(view.container.textContent).toContain("output a");
    },
  );

  it.each(["bash", "edit", "write"])(
    "matches %s manual choice, aging, idle and remount conventions",
    (name) => {
      const log = [use("a", name), result("a", false, name)];
      const view = feed(log);
      toggle(view.rows()[0], false);
      view.update([...log], false);
      expect(view.rows()[0].open).toBe(false);
      toggle(view.rows()[0], true);
      view.update([...log, use("b"), result("b")], false);
      expect(view.rows()[0].open).toBe(false);
      expect(view.rows()[0].querySelector(".pi-tool-body")).toBeNull();
      toggle(view.rows()[0], true);
      expect(view.rows()[0].textContent).toContain("output a");
      view.update([...log, use("b"), result("b")], false);
      expect(view.rows()[0].open).toBe(true);
      toggle(view.rows()[0], false);
      expect(view.rows()[0].querySelector(".pi-tool-body")).toBeNull();
      view.unmount();
      const reopened = feed(log);
      expect(reopened.rows()[0].open).toBe(true);
    },
  );
});
