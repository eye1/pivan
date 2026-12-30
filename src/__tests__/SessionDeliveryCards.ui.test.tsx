import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import type { PiSessionDelivery, PiSessionDeliveryEvent } from "../shared/piSessionDelivery";

const source: PiSessionDeliveryEvent = {
  kind: "event",
  id: "normal",
  task: "epics/E0001-demo/T0001-sample-worker",
  taskId: "T0001",
  time: "2026-12-21T20:04:00Z",
  role: "implementation",
  sessionId: "7",
  lane: "Review/PR",
  endedWith: "normal",
  reply: "**Review ready**",
  truncated: true,
  transcript: "/fixture/home/.pi/agent/sessions/source.jsonl",
  raw: '{"id":"normal"}',
};

it("opens event work without duplicating replies and keeps disclosure through history compaction", () => {
  const onOpenMarkdownLink = vi.fn();
  const log: PiRpcActivityEntry[] = [
    {
      type: "status",
      ts: 1,
      status: "Delivered watch event",
      delivery: { inputs: [source] },
    },
    { type: "tool-use", id: "work", name: "bash", input: { command: "echo ok" }, ts: 2 },
    { type: "tool-result", toolUseId: "work", content: "ok", isError: false, ts: 3 },
    {
      type: "text",
      delta: "Waiting for [the PR](https://example.test/pr)",
      assistantMessage: { finalized: true },
      ts: 4,
    },
  ];
  const feed = (activityLog: PiRpcActivityEntry[], isRunning = false) => (
    <ActivityFeed
      activityLog={activityLog}
      isRunning={isRunning}
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
  const { container, rerender, unmount } = render(feed(log, true));
  const turnName = "Work in response to T0001";
  const toggle = screen.getByRole("button", { name: turnName });
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByRole("button", { name: "the PR" })).toBeNull();
  expect(container.querySelector(".pi-session-delivery")).toBeNull();

  rerender(feed(log));
  const link = screen.getByRole("button", { name: "the PR" });
  fireEvent.click(link);
  expect(onOpenMarkdownLink).toHaveBeenCalledWith("https://example.test/pr");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const summary = container.querySelector(".pi-session-delivery summary")! as HTMLElement;
  expect(summary).toBeVisible();
  expect(summary).toHaveAccessibleName("Message from worker · Review/PR");
  const card = expand(summary);
  expect(card.getByText("Review ready")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "the PR" })).toHaveLength(1);

  fireEvent.click(toggle);
  expect(summary).not.toBeVisible();
  fireEvent.click(toggle);
  expect(card.getByText("Review ready")).toBeVisible();

  const agedLog = trimAndCompactActivity([
    ...log,
    ...Array.from({ length: 240 }, (_, i): PiRpcActivityEntry => ({
      type: "user-input",
      text: `Operator follow-up ${i}`,
      ts: 5 + i,
    })),
  ]);
  expect(agedLog[0]).toMatchObject({ type: "compact", originalType: "status" });
  rerender(feed(agedLog));
  expect(screen.getByRole("button", { name: turnName })).toBe(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(card.getByText("Review ready")).toBeVisible();
  unmount();
  const reopened = render(feed(agedLog));
  expect(screen.getByRole("button", { name: turnName })).toHaveAttribute("aria-expanded", "false");
  expect(reopened.container.querySelector(".pi-session-delivery")).toBeNull();
  expect(screen.getByText(/Waiting for/)).toBeVisible();
});

function expand(summary: HTMLElement) {
  const details = summary.closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  return within(details);
}

it("discloses each grouped input in order", () => {
  const decision = "Questionnaire answers:\n- Scope: minimal\n- Checks:\n  - Layout\n  - History";
  const delivery: PiSessionDelivery = {
    inputs: [
      source,
      {
        kind: "message",
        sender: "22",
        text: "Review **the patch**.",
        decision: false,
        raw: "{direction}",
      },
      {
        kind: "message",
        sender: "31",
        text: decision,
        decision: true,
        answers: ["Scope: minimal", "Checks:"],
        raw: "{decision}",
      },
    ],
  };
  const onOpenMarkdownLink = vi.fn();
  const { container } = render(
    <ActivityEntry
      entry={{
        type: "status",
        ts: 1,
        status: "Model-facing authority line and envelope",
        delivery,
      }}
      isStreaming={false}
      onOpenMarkdownLink={onOpenMarkdownLink}
    />,
  );
  const [event, direction, answer] = Array.from(container.querySelectorAll("summary"));
  expect(event).toHaveAccessibleName("Message from worker · T0001 · Review/PR");
  expect(event).not.toHaveTextContent("normal");
  expect(direction).toHaveTextContent(/Direction.*Session 22/);
  expect(answer).toHaveTextContent(/Operator decision.*Scope: minimal/);
  expect(answer).not.toHaveTextContent("Session 31");
  expect([...container.querySelectorAll("details[open] > summary")]).toEqual([answer]);
  expect(screen.queryByText("Review ready")).not.toBeInTheDocument();
  expect(screen.queryByText(/Model-facing authority line/)).not.toBeInTheDocument();

  const eventCard = expand(event);
  expect(eventCard.getByText("Review ready").tagName).toBe("STRONG");
  expect(eventCard.getByText("Truncated")).toBeVisible();
  expect(eventCard.queryByRole("button", { name: /checklist|copy transcript path/i })).toBeNull();
  expect(eventCard.queryByText(/^(Lane|Ended):/)).toBeNull();
  expect(eventCard.getAllByText((_, element) => element?.tagName === "TIME")).toHaveLength(1);
  expect(eventCard.queryByText(source.raw)).not.toBeInTheDocument();
  expect(expand(eventCard.getByText("Raw event")).getByText(source.raw)).toBeVisible();

  expect(expand(direction).getByText("the patch").tagName).toBe("STRONG");
  const decisionCard = within(
    answer.parentElement!.querySelector<HTMLElement>(".pi-delivery-body")!,
  );
  expect(decisionCard.getByText("Session 31")).toBeVisible();
  expect(decisionCard.getByText("Scope: minimal")).toBeVisible();
  const options = within(decisionCard.getByText("Checks:")).getByRole("list");
  expect(
    within(options)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Layout", "History"]);
});

it("retains the creator request and opens reply Markdown links", () => {
  const onOpenMarkdownLink = vi.fn();
  const { container } = render(
    <ActivityEntry
      entry={{
        type: "status",
        ts: 1,
        status: "",
        delivery: {
          inputs: [
            {
              ...source,
              task: "",
              taskId: "",
              creatorRequestId: "req-1",
              reply: "[Plan](plan.md)",
            },
          ],
        },
      }}
      isStreaming={false}
      onOpenMarkdownLink={onOpenMarkdownLink}
    />,
  );
  const eventCard = expand(container.querySelector("summary")!);
  expect(eventCard.getByText("Request req-1")).toBeVisible();
  fireEvent.click(eventCard.getByRole("button", { name: "Plan" }));
  expect(onOpenMarkdownLink).toHaveBeenCalledExactlyOnceWith("plan.md");
});

it.each([
  ["error", "Error"],
  ["stop", "Stop"],
  ["future-ending", "future-ending"],
])("shows the %s ending in the summary", (endedWith, label) => {
  const { container } = render(
    <ActivityEntry
      entry={{
        type: "status",
        ts: 1,
        status: "",
        delivery: { inputs: [{ ...source, endedWith }] },
      }}
      isStreaming={false}
    />,
  );
  expect(container.querySelector("summary")).toHaveTextContent(label);
});

it("keeps an unparsed notice as selectable plain text instead of inventing a card", () => {
  const status = "[Pivan session delivery]\nSaved text only; envelope unavailable.";
  const { container } = render(
    <ActivityEntry entry={{ type: "status", ts: 1, status }} isStreaming={false} />,
  );
  expect(container.querySelector(".pi-entry-status")?.textContent).toBe(status);
  expect(container.querySelector("details")).toBeNull();
});
