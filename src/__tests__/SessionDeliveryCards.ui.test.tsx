import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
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

function expand(summary: HTMLElement) {
  const details = summary.closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  return within(details);
}

it("discloses each grouped input in order and routes checklist links through the Markdown opener", () => {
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
  expect(event).toHaveTextContent(/T0001.*Implementation.*Review\/PR.*normal/);
  expect(direction).toHaveTextContent(/Direction.*Session 22/);
  expect(answer).toHaveTextContent(/Operator decision.*Session 31/);
  expect(container.querySelectorAll("details[open]")).toHaveLength(0);
  expect(screen.queryByText("Review ready")).not.toBeInTheDocument();
  expect(screen.queryByText(/Model-facing authority line/)).not.toBeInTheDocument();

  const eventCard = expand(event);
  expect(eventCard.getByText("Review ready").tagName).toBe("STRONG");
  expect(eventCard.getByText("Truncated")).toBeVisible();
  fireEvent.click(eventCard.getByRole("button", { name: "T0001 checklist" }));
  expect(onOpenMarkdownLink).toHaveBeenCalledExactlyOnceWith(`${source.task}/checklist.md`);
  expect(eventCard.queryByText(source.raw)).not.toBeInTheDocument();
  expect(expand(eventCard.getByText("Raw event")).getByText(source.raw)).toBeVisible();

  expect(expand(direction).getByText("the patch").tagName).toBe("STRONG");
  const decisionCard = expand(answer);
  expect(decisionCard.getByText("Scope: minimal")).toBeVisible();
  const options = within(decisionCard.getByText("Checks:")).getByRole("list");
  expect(
    within(options)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Layout", "History"]);
});

it("lets the operator copy a transcript path from a compacted event", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const { container } = render(
      <ActivityEntry
        entry={{
          type: "compact",
          originalType: "status",
          title: "Status",
          id: "older",
          ts: 1,
          delivery: { inputs: [source] },
        }}
        isStreaming={false}
      />,
    );
    const eventCard = expand(container.querySelector("summary")!);
    fireEvent.click(eventCard.getByRole("button", { name: "Copy transcript path" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(source.transcript);
    expect(await eventCard.findByRole("status")).toHaveTextContent("Copied");
  } finally {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("keeps an unparsed notice as selectable plain text instead of inventing a card", () => {
  const status = "[Pivan session delivery]\nSaved text only; envelope unavailable.";
  const { container } = render(
    <ActivityEntry entry={{ type: "status", ts: 1, status }} isStreaming={false} />,
  );
  expect(container.querySelector(".pi-entry-status")?.textContent).toBe(status);
  expect(container.querySelector("details")).toBeNull();
});
