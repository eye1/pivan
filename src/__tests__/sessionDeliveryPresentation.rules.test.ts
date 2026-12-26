import { describe, expect, it } from "vitest";
import {
  presentEventTurn,
  presentSessionDeliveryEvent,
} from "../features/session-interaction/model/sessionDeliveryPresentation";
import type { PiSessionDeliveryEvent } from "../shared/piSessionDelivery";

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

  it.each([
    ["implementation", "worker"],
    ["planning", "planner"],
    ["review", "reviewer"],
    ["friction", "friction session"],
  ] as const)("names the %s sender as %s", (role, label) => {
    expect(presentSessionDeliveryEvent({ ...event, role }).role).toBe(label);
  });

  it("identifies a turn with one task even if it delivered several messages", () => {
    const source: PiSessionDeliveryEvent = {
      ...event,
      kind: "event",
      id: "one",
      sessionId: "1",
      raw: "{}",
      transcript: "",
      truncated: false,
    };
    expect(presentEventTurn([source, { ...source, id: "two" }]).singleTask).toBe(event.task);
    expect(
      presentEventTurn([
        source,
        { ...source, id: "two", task: "epics/E0001-demo/T0002-other", taskId: "T0002" },
      ]).singleTask,
    ).toBeNull();
  });

  it("identifies an unpublished creator", () => {
    expect(
      presentSessionDeliveryEvent({ ...event, task: "", taskId: "", role: "planning", lane: null }),
    ).toMatchObject({
      taskLabel: "Delegated creator",
      role: "planner",
      lane: null,
    });
  });
});
