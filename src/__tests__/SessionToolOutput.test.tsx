import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityFeed } from "../components/ActivityFeed";
import { ActivityEntry } from "../components/PiActivityEntry";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

const output = (count: number) =>
  Array.from({ length: count }, (_, i) => `output ${i + 1}`).join("\n");
const result = (
  toolName?: string,
  count = 25,
  isError = false,
): Extract<PiRpcActivityEntry, { type: "tool-result" }> => ({
  type: "tool-result",
  toolUseId: "tool-1",
  toolName,
  content: output(count),
  isError,
  ts: 2,
});
const use = (name: string): Extract<PiRpcActivityEntry, { type: "tool-use" }> => ({
  type: "tool-use",
  id: "tool-1",
  name,
  input: { command: "print all output" },
  ts: 1,
});
const streaming = (count: number, toolName = "bash"): PiRpcActivityEntry => ({
  type: "tool-output-streaming",
  toolUseId: "tool-1",
  toolName,
  content: output(count),
  ts: 2,
});

function expectCapped(container: HTMLElement, omitted = 15) {
  expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(output(10));
  expect(container.querySelector(".pi-tool-output-omitted")?.textContent).toBe(
    `${omitted} more ${omitted === 1 ? "line" : "lines"} · Full output in AI Trace`,
  );
  expect(container.textContent).not.toContain("output 11");
}

function toggle(details: HTMLDetailsElement, open: boolean) {
  details.open = open;
  fireEvent(details, new Event("toggle"));
}

describe("Session tool output", () => {
  it("does not infer empty provenance from historical strings or suppress completed empty results", () => {
    const entry = { ...streaming(1), content: '{"content":[]}' };
    const { container, rerender } = render(<ActivityFeed activityLog={[entry]} isRunning />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
    for (const isError of [false, true]) {
      rerender(
        <ActivityFeed
          activityLog={[{ ...result("custom_tool", 0, isError), content: "" }]}
          isRunning={false}
        />,
      );
      expect(container.querySelector(".pi-entry-body")).not.toBeNull();
      expect(container.querySelector(".pi-entry-pre")).not.toBeNull();
    }
  });

  it("keeps retained meaningful streaming output capped in Session but not in diagnostics", () => {
    const entry: PiRpcActivityEntry = {
      type: "tool-output-streaming",
      toolUseId: "tool-1",
      toolName: "bash",
      content: '{"content":[]}',
      sessionContent: output(25),
      ts: 1,
    };
    const { container, rerender } = render(<ActivityFeed activityLog={[entry]} isRunning />);
    expectCapped(container);
    rerender(<ActivityEntry entry={entry} isStreaming />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
  });

  it.each(["bash", "custom_search"])(
    "caps paired %s success and error without mutating results",
    (name) => {
      const entry = result(name);
      const { container, rerender } = render(
        <ActivityFeed activityLog={[use(name), entry]} isRunning={false} />,
      );
      expectCapped(container);
      expect(entry.type === "tool-result" && entry.content).toBe(output(25));
      if (name === "bash")
        expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ print all output");
      rerender(
        <ActivityFeed activityLog={[use(name), result(name, 25, true)]} isRunning={false} />,
      );
      expectCapped(container);
      expect(container.querySelector(".pi-tool-error")).not.toBeNull();
      const details = container.querySelector("details")!;
      toggle(details, false);
      toggle(details, true);
      expectCapped(container);
      expect(container.querySelector("button")).toBeNull();
    },
  );

  it("updates streaming counts at the boundary and preserves the cap on completion", () => {
    const { container, rerender } = render(
      <ActivityFeed activityLog={[use("bash"), streaming(10)]} isRunning />,
    );
    expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
    rerender(<ActivityFeed activityLog={[use("bash"), streaming(11)]} isRunning />);
    expectCapped(container, 1);
    rerender(<ActivityFeed activityLog={[use("bash"), streaming(25)]} isRunning />);
    expectCapped(container);
    rerender(
      <ActivityFeed activityLog={[use("bash"), streaming(25), result("bash")]} isRunning={false} />,
    );
    expectCapped(container);
    expect(container.querySelectorAll(".pi-tool-output-omitted")).toHaveLength(1);
  });

  it.each([undefined, "bash", "custom_tool"])("caps unpaired %s results and errors", (name) => {
    const { container, rerender } = render(
      <ActivityFeed activityLog={[result(name)]} isRunning={false} />,
    );
    expectCapped(container);
    rerender(<ActivityFeed activityLog={[result(name, 25, true)]} isRunning={false} />);
    expectCapped(container);
    expect(container.querySelector(".pi-tool-meta")?.textContent).toBe("error");
  });

  it("keeps an aged result capped after lazy manual reopening", () => {
    const { container } = render(
      <ActivityFeed
        activityLog={[
          use("bash"),
          result("bash"),
          { ...use("other"), id: "tool-2", ts: 3 },
          { ...result("other", 1), toolUseId: "tool-2", ts: 4 },
        ]}
        isRunning={false}
      />,
    );
    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector(".pi-entry-pre")).toBeNull();
    toggle(details, true);
    expectCapped(details);
  });

  it("propagates Session policy through hydration while shared callers remain full", () => {
    const compact: PiRpcActivityEntry = {
      type: "compact",
      id: "old",
      title: "Historical result",
      originalType: "tool-result",
      ts: 1,
    };
    const { container, rerender } = render(
      <ActivityFeed activityLog={[compact]} isRunning={false} />,
    );
    expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
    const hydrated = { ...compact, hydratedEntry: result("custom_tool") };
    rerender(<ActivityFeed activityLog={[hydrated]} isRunning={false} />);
    expectCapped(container);
    rerender(<ActivityEntry entry={hydrated} isStreaming={false} />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(output(25));
    expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
  });

  it.each(["read", "Read", "write", "edit"])(
    "exempts %s ordinary fallback and streaming output",
    (name) => {
      const { container, rerender } = render(
        <ActivityFeed activityLog={[result(name)]} isRunning={false} />,
      );
      expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(output(25));
      rerender(<ActivityFeed activityLog={[streaming(25, name)]} isRunning />);
      expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(output(25));
      expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
    },
  );
});
