import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { renderWithProviders } from "./test-utils";

const protocol = JSON.stringify({
  type: "pivan-questionnaire",
  title: "Choose scope",
  questions: [
    {
      id: "scope",
      label: "Scope",
      prompt: "Which scope?",
      options: [{ value: "small", label: "Small" }],
      allowOther: true,
    },
  ],
});
const answer = (n: number): Extract<PiRpcActivityEntry, { type: "text" }> => ({
  type: "text",
  delta: `Answer ${n} **body**`,
  ts: n,
});
function interleaved(count: number): PiRpcActivityEntry[] {
  return Array.from({ length: count }, (_, i): PiRpcActivityEntry[] => [
    { type: "user-input", text: `Turn ${i}`, ts: i },
    { type: "thinking", delta: `Thinking ${i}`, complete: true, ts: i },
    { type: "tool-use", id: `tool-${i}`, name: "bash", input: { command: "echo result" }, ts: i },
    { type: "tool-result", toolUseId: `tool-${i}`, content: `Result ${i}`, isError: false, ts: i },
    answer(i + 1),
  ]).flat();
}
function assistantRows(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLDetailsElement>("details.pi-entry-assistant"));
}
function toggle(row: HTMLDetailsElement, open: boolean) {
  row.open = open;
  fireEvent(row, new Event("toggle"));
}

describe("Session assistant expansion budget", () => {
  it.each([9, 10, 11])(
    "keeps the exact latest ten of %i answers independently of heavy activity",
    (count) => {
      const view = renderWithProviders(
        <ActivityFeed activityLog={interleaved(count)} isRunning={false} />,
      );
      const rows = assistantRows(view.container);
      expect(rows).toHaveLength(count);
      expect(
        rows
          .filter((row) => row.open)
          .map((row) => row.querySelector(".pi-entry-body")?.textContent),
      ).toEqual(
        Array.from(
          { length: Math.min(count, 10) },
          (_, i) => `Answer ${Math.max(1, count - 9) + i} body`,
        ),
      );
      expect(view.container.querySelectorAll("details.pi-entry-thinking[open]")).toHaveLength(0);
      expect(view.container.querySelectorAll("details.pi-tool-entry[open]")).toHaveLength(0);
      if (count === 11) {
        expect(rows[0].querySelector(".pi-entry-body")).toBeNull();
        toggle(rows[0], true);
        expect(rows[0]).toHaveTextContent("Answer 1 **body**");
      }
    },
  );

  it("detaches only the newly aged answer and preserves manual reopen/close across updates", () => {
    const ten = Array.from({ length: 10 }, (_, i) => answer(i + 1));
    const view = renderWithProviders(<ActivityFeed activityLog={ten} isRunning={false} />);
    toggle(assistantRows(view.container)[0], false);
    view.rerender(<ActivityFeed activityLog={[...ten]} isRunning={false} />);
    expect(assistantRows(view.container)[0].open).toBe(false);
    const eleven = [...ten, answer(11)];
    view.rerender(<ActivityFeed activityLog={eleven} isRunning={false} />);
    expect(assistantRows(view.container)[0].querySelector(".pi-entry-body")).toBeNull();
    toggle(assistantRows(view.container)[0], true);
    view.rerender(<ActivityFeed activityLog={[...eleven]} isRunning={false} />);
    expect(assistantRows(view.container)[0].open).toBe(true);
    view.unmount();
    const remount = renderWithProviders(<ActivityFeed activityLog={eleven} isRunning={false} />);
    expect(assistantRows(remount.container)[0].open).toBe(false);
  });

  it("exempts current-turn text, even finalized metadata, then budgets it on settlement", () => {
    const log: PiRpcActivityEntry[] = [
      ...interleaved(10),
      { type: "user-input", text: "Current turn", ts: 20 },
      { ...answer(11), assistantMessage: { finalized: true } },
      answer(12),
    ];
    const view = renderWithProviders(<ActivityFeed activityLog={log} isRunning />);
    expect(assistantRows(view.container).filter((row) => row.open)).toHaveLength(12);
    expect(view.container.querySelectorAll(".pi-entry-assistant .pi-entry-pre")).toHaveLength(2);
    view.rerender(<ActivityFeed activityLog={log} isRunning={false} />);
    expect(assistantRows(view.container).filter((row) => row.open)).toHaveLength(10);
    expect(assistantRows(view.container)[0].querySelector(".pi-entry-body")).toBeNull();
    expect(assistantRows(view.container)[1].querySelector(".pi-entry-body")).toBeNull();
  });

  it.each([protocol, `Draft context\n\n\`\`\`json\n${protocol}\n\`\`\`\n\nMore context`])(
    "excludes recognized protocol from answer boundaries and budget (%s)",
    (delta) => {
      const log: PiRpcActivityEntry[] = [
        ...interleaved(10),
        { type: "thinking", delta: "Latest reasoning", complete: true, ts: 20 },
        { type: "text", delta, ts: 21 },
      ];
      const clear = vi.fn();
      const view = renderWithProviders(
        <ActivityFeed activityLog={log} isRunning={false} onClearQuestionnaireDraft={clear} />,
      );
      const thinking = view.container.querySelectorAll<HTMLDetailsElement>(
        "details.pi-entry-thinking",
      );
      expect(thinking[thinking.length - 1].open).toBe(true);
      expect(
        view.container.querySelectorAll(".pi-entry-assistant .pi-entry-markdown").length,
      ).toBeGreaterThanOrEqual(10);
      expect(assistantRows(view.container)[0].open).toBe(true);
      expect(view.getByText("Which scope?")).toBeVisible();
      const questionnaire = view.container.querySelector<HTMLDetailsElement>(
        "details.pi-tool-questionnaire",
      )!;
      view.rerender(
        <ActivityFeed
          activityLog={[...log, answer(11)]}
          isRunning={false}
          onClearQuestionnaireDraft={clear}
        />,
      );
      expect(questionnaire.open).toBe(true);
      expect(clear).not.toHaveBeenCalled();
      expect(thinking[thinking.length - 1].isConnected).toBe(false);
      expect(view.container.querySelectorAll("details.pi-entry-thinking[open]")).toHaveLength(0);
    },
  );
});
