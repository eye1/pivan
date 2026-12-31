import { describe, expect, it } from "vitest";
import {
  compactSessionActivity,
  planOpenInteractions,
} from "../features/session-interaction/domain/openQuestionnaire";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import { parseInteractionMessageParts } from "../features/session-interaction/domain/questionnaire";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { PiSessionDelivery } from "../shared/piSessionDelivery";

const wire = { type: "pivan-replies", replies: ["  Shorten it ", "Remove the section"] };
const jsonBlock = (value: unknown) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
const assistant = (delta: string, ts = 1): PiRpcActivityEntry => ({
  type: "text",
  delta,
  ts,
  assistantMessage: { finalized: true },
});
const quickReplyText = `Which change?\n\n${jsonBlock(wire)}`;
const quickReply = (ts = 1) => assistant(quickReplyText, ts);
const delivery = (...inputs: PiSessionDelivery["inputs"]): PiRpcActivityEntry => ({
  type: "status",
  status: "[Pivan session delivery]\n",
  delivery: { inputs },
  ts: 2,
});
const watch = delivery({
  kind: "event",
  id: "watch",
  role: "implementation",
  task: "Fixture",
  taskId: "T0001",
  sessionId: "worker",
  time: "",
  lane: null,
  endedWith: "idle",
  reply: "Changed",
  truncated: false,
  transcript: "",
  raw: "",
});
const decision = (duty = false) =>
  delivery({
    kind: "message",
    duty,
    decision: true,
    sender: "coordinator",
    text: "Use the smaller edit",
    raw: "",
  });
const userInput = (text: string): PiRpcActivityEntry => ({ type: "user-input", text, ts: 4 });

const replyLabels = (log: PiRpcActivityEntry[]) => planOpenInteractions(log).openReplies?.labels;
const labels = ["Shorten it", "Remove the section"];

describe("quick reply protocol", () => {
  it.each(
    [["Docker is running"], labels, ["A", "B", "C"], ["A", "B", "C", "D"]].map((replies) => ({
      replies,
    })),
  )("parses the bare labels $replies", ({ replies }) => {
    expect(parseInteractionMessageParts(jsonBlock({ type: wire.type, replies }))).toEqual([
      { type: "replies", labels: replies },
    ]);
  });

  it("keeps surrounding prose and returns exactly the trimmed labels", () => {
    expect(parseInteractionMessageParts(quickReplyText)).toEqual([
      { type: "text", text: "Which change?\n\n" },
      { type: "replies", labels },
    ]);
  });

  it.each([
    ["extra key", jsonBlock({ ...wire, description: "unrecognized" })],
    ["missing replies", jsonBlock({ type: wire.type, labels })],
    ["blank", jsonBlock({ ...wire, replies: ["A", "  "] })],
    ["slash command", jsonBlock({ ...wire, replies: ["A", " /compact"] })],
    ["object", jsonBlock({ ...wire, replies: ["A", { label: "B" }] })],
    ["zero labels", jsonBlock({ ...wire, replies: [] })],
    ["five labels", jsonBlock({ ...wire, replies: ["A", "B", "C", "D", "E"] })],
    ["unfenced JSON", JSON.stringify(wire)],
    ["different language", jsonBlock(wire).replace("```json", "```text")],
    ["mismatched fence", jsonBlock(wire).slice(0, -3) + "~~~"],
    ["streaming partial", jsonBlock(wire).slice(0, -3)],
  ])("leaves %s as text", (_case, message) => {
    expect(parseInteractionMessageParts(message)).toBeNull();
  });
});

describe("quick reply transcript lifetime", () => {
  it.each([
    ["typed text", userInput("Something else")],
    ["pressed label", userInput("Shorten it")],
    [
      "compacted answer",
      { type: "compact", originalType: "user-input", id: "user", title: "User", ts: 4 },
    ],
    ["coordinator decision", decision()],
    ["duty decision", decision(true)],
  ] satisfies Array<[string, PiRpcActivityEntry]>)(
    "retires all earlier reply blocks after %s",
    (_case, answer) => {
      const saved: PiRpcActivityEntry[] = [
        quickReply(),
        watch,
        assistant("Another update"),
        quickReply(3),
        answer,
      ];
      expect(replyLabels(saved)).toBeUndefined();
      expect(planOpenInteractions(compactSessionActivity(saved)).activeReplyRows.size).toBe(0);
    },
  );

  it("does not treat a watch, a direction, or a marker outside assistant text as an answer or a question", () => {
    const direction = delivery({
      kind: "message",
      decision: false,
      sender: "another",
      text: jsonBlock(wire),
      raw: "",
    });
    const toolResult: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "unused",
      ts: 3,
      content: jsonBlock(wire),
      isError: false,
    };
    expect(replyLabels([direction, toolResult, userInput(jsonBlock(wire))])).toBeUndefined();
    expect(
      replyLabels([quickReply(), watch, direction, toolResult, assistant("Another update")]),
    ).toEqual(labels);
  });

  it("keeps older buttons visible inside a folded watch turn without displacing an open form", () => {
    const form = assistant(
      jsonBlock({
        type: "pivan-questionnaire",
        title: "Scope",
        questions: [{ prompt: "Which?", options: ["A"] }],
      }),
    );
    const later = Array.from({ length: 60 }, (_, i) => assistant(`Update ${i}`, i + 10));
    const log = compactSessionActivity([form, watch, quickReply(3), quickReply(4), ...later]);
    const plan = buildActivityFeedPresentationPlan(log, buildActivityFeedRenderPlan(log), false);
    expect(plan.openQuestion).toMatchObject({ index: 0, payload: { title: "Scope" } });
    expect(plan.openReplies).toMatchObject({ index: 3, labels });
    expect(plan.rows[0]).toMatchObject({ kind: "interaction-protocol", collapsed: false });
    const turn = plan.rows.find((row) => row.kind === "event-turn");
    for (const index of [2, 3]) {
      expect(turn?.visibleIndexes.has(index)).toBe(true);
      expect(turn?.entries.find((row) => row.index === index)).toMatchObject({
        kind: "interaction-protocol",
        collapsed: false,
        repliesActive: true,
      });
    }
  });
});
