import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { SESSION_OUTPUT_LINE_LIMIT } from "../features/session-interaction/domain/sessionOutputLimit";

const output = (count: number) =>
  Array.from({ length: count }, (_, i) => `output ${i + 1}`).join("\n");
const result = (
  toolName?: string,
  count = SESSION_OUTPUT_LINE_LIMIT + 5,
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
const streaming = (
  count: number,
  toolName = "bash",
): Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }> => ({
  type: "tool-output-streaming",
  toolUseId: "tool-1",
  toolName,
  content: output(count),
  ts: 2,
});
function expectTail(container: HTMLElement, count = SESSION_OUTPUT_LINE_LIMIT + 5) {
  expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(
    output(count).split("\n").slice(-SESSION_OUTPUT_LINE_LIMIT).join("\n"),
  );
  const omitted = count - SESSION_OUTPUT_LINE_LIMIT;
  expect(container.querySelector(".pi-tool-output-omitted")?.textContent).toBe(
    `${omitted} older ${omitted === 1 ? "line" : "lines"} trimmed · Available output in AI Trace`,
  );
  expect(container.querySelector(".pi-session-tool-output")).not.toBeNull();
}
function toggle(details: HTMLDetailsElement, open: boolean) {
  details.open = open;
  fireEvent(details, new Event("toggle"));
}

describe("Session tool output", () => {
  it("does not infer empty provenance or suppress completed empty results", () => {
    const entry = { ...streaming(1), content: '{"content":[]}' };
    const { container, rerender } = render(<ActivityFeed activityLog={[entry]} isRunning />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
    rerender(<ActivityFeed activityLog={[{ ...entry, sessionContent: "" }]} isRunning />);
    expect(container.querySelector(".pi-entry-body")).toBeNull();
    for (const isError of [false, true]) {
      rerender(
        <ActivityFeed activityLog={[result("custom_tool", 0, isError)]} isRunning={false} />,
      );
      expect(container.querySelector(".pi-entry-body")).toBeNull();
      const details = container.querySelector("details")!;
      toggle(details, true);
      expect(container.querySelector(".pi-entry-pre")).not.toBeNull();
      toggle(details, false);
    }
  });

  it("uses retained meaningful streaming text only in Session", () => {
    const entry: PiRpcActivityEntry = {
      ...streaming(SESSION_OUTPUT_LINE_LIMIT + 5),
      sessionContent: output(SESSION_OUTPUT_LINE_LIMIT + 5),
      content: '{"content":[]}',
    };
    const { container, rerender } = render(<ActivityFeed activityLog={[entry]} isRunning />);
    expectTail(container);
    rerender(<ActivityEntry entry={entry} isStreaming />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
  });

  it.each(["bash", "custom_search"])(
    "tails paired %s success and error without mutating results",
    (name) => {
      const entry = result(name);
      const { container, rerender } = render(
        <ActivityFeed activityLog={[use(name), entry]} isRunning={false} />,
      );
      expectTail(container);
      expect(entry.content).toBe(output(SESSION_OUTPUT_LINE_LIMIT + 5));
      if (name === "bash")
        expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ print all output");
      rerender(
        <ActivityFeed
          activityLog={[use(name), result(name, SESSION_OUTPUT_LINE_LIMIT + 5, true)]}
          isRunning={false}
        />,
      );
      expectTail(container);
      expect(container.querySelector(".pi-tool-error")).not.toBeNull();
      const details = container.querySelector("details")!;
      toggle(details, false);
      toggle(details, true);
      expectTail(container);
    },
  );

  it("updates streaming boundaries and retains the tail on completion", () => {
    const { container, rerender } = render(
      <ActivityFeed activityLog={[use("bash"), streaming(SESSION_OUTPUT_LINE_LIMIT)]} isRunning />,
    );
    expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
    for (const count of [SESSION_OUTPUT_LINE_LIMIT + 1, SESSION_OUTPUT_LINE_LIMIT + 5]) {
      rerender(<ActivityFeed activityLog={[use("bash"), streaming(count)]} isRunning />);
      expectTail(container, count);
    }
    rerender(
      <ActivityFeed
        activityLog={[use("bash"), streaming(SESSION_OUTPUT_LINE_LIMIT + 5), result("bash")]}
        isRunning={false}
      />,
    );
    expectTail(container);
    expect(container.querySelectorAll(".pi-tool-output-omitted")).toHaveLength(1);
  });

  it.each([undefined, "bash", "custom_tool"])("tails unpaired %s results and errors", (name) => {
    for (const isError of [false, true]) {
      const { container, unmount } = render(
        <ActivityFeed
          activityLog={[result(name, SESSION_OUTPUT_LINE_LIMIT + 5, isError)]}
          isRunning={false}
        />,
      );
      const details = container.querySelector("details")!;
      expect(details.open).toBe(false);
      expect(details.querySelector(".pi-entry-pre")).toBeNull();
      if (isError) expect(details.querySelector(".pi-tool-meta")).toHaveTextContent("error");
      toggle(details, true);
      expectTail(details);
      unmount();
    }
  });

  it("keeps an aged result lazy until reopening", () => {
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
    expectTail(details);
  });

  it("propagates Session policy through hydration while diagnostics retain all output", () => {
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
    expectTail(container);
    rerender(<ActivityEntry entry={hydrated} isStreaming={false} />);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(
      output(SESSION_OUTPUT_LINE_LIMIT + 5),
    );
    expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
  });

  it.each(["read", "Read", "write", "edit"])("exempts %s fallback and streaming output", (name) => {
    const { container, rerender } = render(
      <ActivityFeed activityLog={[result(name)]} isRunning={false} />,
    );
    toggle(container.querySelector("details")!, true);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(
      output(SESSION_OUTPUT_LINE_LIMIT + 5),
    );
    rerender(
      <ActivityFeed activityLog={[streaming(SESSION_OUTPUT_LINE_LIMIT + 5, name)]} isRunning />,
    );
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(
      output(SESSION_OUTPUT_LINE_LIMIT + 5),
    );
    expect(container.querySelector(".pi-session-tool-output")).toBeNull();
  });
});
