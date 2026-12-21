import { describe, expect, it } from "vitest";
import { presentSessionDeliveryEvent } from "../features/session-interaction/domain/sessionDeliveryPresentation";

const event = {
  task: "epics/E0001-demo/T0001-sample-worker",
  taskId: "T0001",
  role: "implementation",
  lane: "Review/PR",
  time: "2026-12-21T20:04:00Z",
  endedWith: "normal",
  reply: "   ",
} as const;

describe("session delivery presentation", () => {
  it.each([
    ["normal", null, "No reply"],
    ["error", "Error", "No reply: the turn ended with an error"],
    ["stop", "Stop", "No reply: the turn was stopped"],
    ["future-ending", null, "No reply"],
  ])("describes an empty %s turn without inventing a reply", (endedWith, badge, emptyReply) => {
    expect(presentSessionDeliveryEvent({ ...event, endedWith })).toMatchObject({
      ending: endedWith,
      badge,
      emptyReply,
      reply: null,
    });
  });

  it("keeps reply Markdown and formats the instant using local time", () => {
    const reply = "**Ready**\n\n- Review";
    const value = presentSessionDeliveryEvent({ ...event, reply });
    expect(value.reply).toBe(reply);
    expect(value.localTime).toBe(
      new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(event.time)),
    );
    expect(presentSessionDeliveryEvent({ ...event, time: "not a date" }).localTime).toBeNull();
  });

  it("only links canonical checklists and identifies an unpublished creator", () => {
    expect(presentSessionDeliveryEvent(event).checklistHref).toBe(`${event.task}/checklist.md`);
    expect(
      presentSessionDeliveryEvent({ ...event, task: "epics/../README.md" }).checklistHref,
    ).toBeUndefined();
    expect(
      presentSessionDeliveryEvent({ ...event, task: "", taskId: "", role: "planning", lane: null }),
    ).toMatchObject({
      taskLabel: "Delegated creator",
      role: "Planning",
      lane: "No lane",
      checklistHref: undefined,
    });
  });
});
