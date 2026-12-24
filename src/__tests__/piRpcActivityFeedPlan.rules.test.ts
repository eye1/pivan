import { expect, it } from "vitest";
import { compactSessionActivity } from "../features/session-interaction/domain/openQuestionnaire";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import type { PiSessionDeliveryEvent, PiSessionDeliveryMessage } from "../shared/piSessionDelivery";

const status = (text: string): PiRpcActivityEntry => ({ type: "status", status: text, ts: 1 });
const text = (delta: string) => ({ type: "text", delta, ts: 1 }) as const;
const finalized = (delta: string) => ({ ...text(delta), assistantMessage: { finalized: true } });
const use = (id: string, name = "bash"): PiRpcActivityEntry => ({
  type: "tool-use",
  id,
  name,
  input: { path: "example.ts", command: "echo ok" },
  ts: 1,
});
const result = (toolUseId: string, isError = false) =>
  ({
    type: "tool-result",
    toolUseId,
    content: "output",
    isError,
    ts: 2,
  }) as const;
const compact = (id: string): PiRpcActivityEntry => ({
  type: "compact",
  id,
  originalType: "text",
  title: id,
  ts: 1,
});
const backlog = (count: number) => Array.from({ length: count }, (_, i) => compact(`old-${i}`));
const present = (log: PiRpcActivityEntry[], isRunning = false, hideThinking = false) =>
  buildActivityFeedPresentationPlan(log, buildActivityFeedRenderPlan(log), isRunning, hideThinking);

const event = (id: string, endedWith = "normal"): PiSessionDeliveryEvent => ({
  kind: "event",
  id,
  task: `epics/E0001-demo/${id}-sample`,
  taskId: id,
  time: "2026-12-24T11:00:00Z",
  role: "implementation",
  sessionId: id,
  lane: null,
  endedWith,
  reply: "Worker reply",
  truncated: false,
  transcript: "",
  raw: "",
});
const direction: PiSessionDeliveryMessage = {
  kind: "message",
  sender: "7",
  decision: false,
  text: "Direction",
  raw: "",
};
const delivery = (...inputs: Array<PiSessionDeliveryEvent | PiSessionDeliveryMessage>) =>
  ({
    type: "status",
    status: "[Pivan session delivery]\nEnvelope",
    delivery: { inputs },
    ts: 1,
  }) as const;
const operator = { type: "user-input", text: "Operator asks", ts: 1 } as const;
const initial = {
  type: "initial-prompt",
  text: "Initial prompt",
  source: "manual",
  ts: 1,
} as const;
const protocol =
  '```json\n{"type":"pivan-questionnaire","title":"Scope","questions":[{"id":"scope","prompt":"Scope?","options":["A"]}]}\n```';
const openedTurns = (log: PiRpcActivityEntry[], running = false) =>
  present(log, running).rows.filter((row) => row.kind === "event-turn");
const closedEntries = (row: ReturnType<typeof openedTurns>[number]) =>
  row.entries.filter(({ index }) => row.visibleIndexes.has(index));

it.each(["live", "history"])(
  "folds only event work while retaining forms, questions and rendered statuses (%s)",
  (shape) => {
    const first = delivery(event("T0001", "error"), event("T0002", "stop"));
    const beginning: PiRpcActivityEntry =
      shape === "history"
        ? {
            type: "compact",
            originalType: "status",
            title: "Status",
            detail: first.status,
            delivery: first.delivery,
            ts: 1,
            id: "compacted-first-delivery",
          }
        : first;
    const answer = (delta: string) =>
      shape === "history"
        ? { ...text(delta), hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber: 9 } }
        : finalized(delta);
    const log: PiRpcActivityEntry[] = [
      operator,
      finalized("Reply to operator"),
      beginning,
      use("work"),
      result("work"),
      finalized("Intermediate"),
      status("connected"),
      status("error: interrupted"),
      status("Stopped by operator"),
      status("Provider diagnostic"),
      status("Coordinator mode enabled"),
      { type: "question", id: "q", label: "Question", method: "select", ts: 1 },
      use("form", "questionnaire"),
      result("form"),
      answer(protocol),
      delivery(event("T0003")),
      answer("  **CI running**  "),
      delivery(event("T0004")),
      answer("Task finished.\n\nSee the [PR](https://example.test/pr)."),
    ];
    const { rows } = present(log);
    expect(rows.map(({ kind, index }) => [kind, index])).toEqual([
      ["entry", 0],
      ["entry", 1],
      ["event-turn", 2],
      ["event-turn", 15],
      ["event-turn", 17],
    ]);
    const [form, short, long] = openedTurns(log);
    expect(form.events.map(({ taskId, endedWith }) => [taskId, endedWith])).toEqual([
      ["T0001", "error"],
      ["T0002", "stop"],
    ]);
    expect(form.inlineReply).toBeNull();
    expect(form.entries.map(({ index }) => index)).toEqual([2, 3, 5, 7, 8, 9, 10, 11, 12, 14]);
    expect(closedEntries(form).map(({ index, kind }) => [index, kind])).toEqual([
      [7, "entry"],
      [8, "entry"],
      [9, "entry"],
      [10, "entry"],
      [11, "entry"],
      [12, "questionnaire-pair"],
      [14, "questionnaire-protocol"],
    ]);
    expect(short.inlineReply).toBe("**CI running**");
    expect(closedEntries(short)).toHaveLength(0);
    expect(long.inlineReply).toBeNull();
    expect(closedEntries(long)).toMatchObject([{ index: 18, collapsed: false }]);
  },
);

it.each(["live", "history", "compact"])(
  "keeps every multiline reply below a closed event row before a routine final reply (%s)",
  (shape) => {
    const answer = (delta: string, lineNumber: number) =>
      shape === "live"
        ? finalized(delta)
        : { ...text(delta), hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber } };
    const replies = [
      answer("T0001 finished.\n\nI approved dropping the retry.", 2),
      use("record"),
      result("record"),
      answer("One-line tool update", 5),
      answer("A second finding.\r\nThe operator should see it too.", 6),
    ];
    const log = [
      delivery(event("T0001")),
      ...replies,
      ...(shape === "compact" ? backlog(200) : []),
      answer("Trace recorded.", 7),
    ];
    const [closed] = openedTurns(shape === "compact" ? trimAndCompactActivity(log) : log);
    expect(closed.inlineReply).toBe("Trace recorded.");
    expect(closedEntries(closed).map(({ index }) => index)).toEqual([1, 5]);
    if (shape !== "compact") {
      const [running] = openedTurns([...log, text("Still\nstreaming")], true);
      expect(running).toMatchObject({ running: true, inlineReply: null });
      expect(closedEntries(running).map(({ index }) => index)).toEqual([1, 5]);
    }
  },
);

it("retains all final saved text blocks in order, even when the last is a compact preview", () => {
  const ref = { sessionPath: "/fixture.jsonl", messageId: "final" };
  const log: PiRpcActivityEntry[] = [
    delivery(event("T0001")),
    finalized("Intermediate"),
    { ...text("Part one"), hydrateRef: { ...ref, blockIndex: 0 } },
    {
      type: "thinking",
      delta: "Thinking",
      complete: true,
      ts: 2,
      hydrateRef: { ...ref, blockIndex: 1 },
    },
    { ...text(protocol), hydrateRef: { ...ref, blockIndex: 2 } },
    {
      type: "compact",
      id: "last",
      originalType: "text",
      title: "Assistant",
      detail: "Part three…",
      ts: 2,
      hydrateRef: { ...ref, blockIndex: 3 },
    },
  ];
  const [turn] = openedTurns(log);
  expect(turn.inlineReply).toBeNull();
  expect(closedEntries(turn).map(({ index }) => index)).toEqual([2, 4, 5]);
});

it.each([
  ["operator before event", [operator, delivery(event("T0001"))]],
  ["operator after event", [delivery(event("T0001")), operator]],
  ["initial prompt", [initial, delivery(event("T0001"))]],
  [
    "compacted operator",
    [
      { type: "compact", id: "user", originalType: "user-input", title: "User", ts: 1 } as const,
      delivery(event("T0001")),
    ],
  ],
  ["direction before event", [delivery(direction), delivery(event("T0001"))]],
  ["direction after event", [delivery(event("T0001")), delivery(direction)]],
  ["mixed input", [delivery(event("T0001"), direction)]],
  ["unstructured delivery", [status("[Pivan session delivery]\nUnstructured")]],
  ["empty delivery", [delivery()]],
  ["ordinary conversation", [operator]],
])("does not fold a shared or unknown turn: %s", (_label, inputs) => {
  const log = [...inputs, finalized("Do not fold this response")];
  expect(openedTurns(log)).toEqual([]);
  expect(present(log).rows.at(-1)).toMatchObject({ kind: "entry", collapsed: false });
});

it.each([operator, delivery(direction)])(
  "leaves new input and its reply outside a settled event row",
  (input) => {
    const log = [
      delivery(event("T0001")),
      finalized("CI pending"),
      input,
      finalized("Answer to direction"),
    ];
    expect(present(log).rows.map(({ kind, index }) => [kind, index])).toEqual([
      ["event-turn", 0],
      ["entry", 2],
      ["entry", 3],
    ]);
  },
);

it("does not fold a mid-turn prelude, and stops waiting for operator replies at a questionnaire", () => {
  const log = [
    use("older"),
    result("older"),
    finalized("Preceding answer"),
    operator,
    finalized(protocol),
    delivery(event("T0001")),
    finalized("CI pending"),
  ];
  expect(present(log).rows.map(({ kind }) => kind)).toEqual([
    "tool-pair",
    "entry",
    "entry",
    "questionnaire-protocol",
    "event-turn",
  ]);
});

it("shows the last event turn working without hiding a concurrent question, form or diagnostic", () => {
  const log: PiRpcActivityEntry[] = [
    delivery(event("T0001")),
    finalized("First reply"),
    delivery(event("T0002")),
    finalized(protocol),
    { type: "question", id: "q", method: "select", label: "Pick", ts: 1 },
    status("Stopped by operator"),
    finalized("Second reply"),
  ];
  const [first, last] = openedTurns(log, true);
  expect(first).toMatchObject({ running: false, inlineReply: "First reply" });
  expect(last).toMatchObject({ running: true, inlineReply: null });
  expect(closedEntries(last).map(({ index }) => index)).toEqual([3, 4, 5]);
  expect(openedTurns(log)[1]).toMatchObject({ running: false, inlineReply: "Second reply" });
});

it("does not spend visible Markdown slots on folded work, and keeps an open question in the folded turn", () => {
  const log = [
    operator,
    finalized("Operator answer"),
    delivery(event("setup")),
    finalized(protocol),
    finalized("A problem.\n\nKeep this expanded."),
    ...Array.from({ length: 19 }, (_, i) => [
      delivery(event(`T${i}`)),
      finalized("Interim"),
      finalized("Routine"),
    ]).flat(),
  ];
  const { rows, collapsedQuestionnaireKeys } = present(log);
  expect(rows[1]).toMatchObject({ kind: "entry", renderMarkdown: true, collapsed: false });
  expect(closedEntries(openedTurns(log)[0])).toMatchObject([
    { kind: "questionnaire-protocol", collapsed: false },
    { kind: "entry", renderMarkdown: true, collapsed: false },
  ]);
  expect(collapsedQuestionnaireKeys).toEqual([]);
});

it.each([
  ["", true],
  ["Pi run started", true],
  ["Turn ended; awaiting Pi settlement", true],
  ["Pi low-level run ended; awaiting settlement", true],
  ["Queue updated: 1 steering, 0 follow-up", true],
  ["Pi is still active", true],
  ["Pi is still active · 12 pending", true],
  ["Compaction complete; awaiting Pi settlement", true],
  ["Attempt 1/3 · delay 500ms", true],
  [
    "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
    true,
  ],
  ["Compacting context...", true],
  ["  pI IS cOmPaCtInG\n", true],
  ["error: connection lost", false],
  ["Operation aborted", false],
  ["Provider returned a new diagnostic status", false],
  ["Pi is compacting: failed", false],
  ["Compaction failed; manual recovery required", false],
  ["Pi RPC did not answer quiet-session reconciliation; use manual recovery.", false],
  ["Context compacted", false],
  ["Context auto-compacted; continuing…", false],
  ["Compaction cancelled", false],
  ["Auto-compaction cancelled; continuing…", false],
  ["Compaction failed: provider unavailable", false],
  ["Auto-compaction failed: no model", false],
  ["Compaction ended; result unavailable", false],
])("status %j has hidden=%s in live and compact history", (message, hidden) => {
  const log: PiRpcActivityEntry[] = [
    status(message),
    {
      type: "compact",
      id: "detail",
      originalType: "status",
      title: "Status",
      detail: message,
      ts: 2,
    },
    { type: "compact", id: "title", originalType: "status", title: message, ts: 3 },
  ];
  expect([...buildActivityFeedRenderPlan(log).hiddenStatusIndexes]).toEqual(
    hidden ? [0, 1, 2] : [],
  );
  expect(present(log).rows.map(({ index }) => index)).toEqual(hidden ? [] : [0, 1, 2]);
});

it("suppresses only status records, while finding turn and tool boundaries without mutating history", () => {
  const message = "Pi is compacting";
  const log: PiRpcActivityEntry[] = [
    status(message),
    text(message),
    { type: "user-input", text: message, ts: 1 },
    use("a"),
    { ...result("a"), content: message },
    compact(message),
    { type: "status", status: "debug diagnostic", ts: 2, debugOnly: true },
  ];
  const original = structuredClone(log);
  const index = buildActivityFeedRenderPlan(log);
  expect([...index.hiddenStatusIndexes]).toEqual([0, 6]);
  expect(index.latestUserInputIdx).toBe(2);
  expect(index.pairedResultIndexByToolUseIndex.get(3)).toBe(4);
  expect(present(log).rows.map((row) => row.index)).toEqual([1, 2, 3, 5]);
  expect(present(log).rows[2]).toMatchObject({ kind: "tool-pair", tr: { content: message } });
  expect(log).toEqual(original);
});

it("pairs every result in a large log by ID, even when results arrive out of order", () => {
  const ids = Array.from({ length: 1_000 }, (_, i) => `tool-${i}`);
  const log = [...ids.map((id) => use(id)), ...[...ids].reverse().map((id) => result(id))];
  const indexes = ids.map((_, i) => [999 - i, 1_000 + i]);
  const plan = buildActivityFeedRenderPlan(log);
  expect([...plan.pairedResultIndexByToolUseIndex]).toEqual(indexes);
  expect([...plan.pairedResultIndexes]).toEqual(indexes.map(([, index]) => index));
});

it("suppresses replaced streaming calls and outputs, but keeps unresolved activity and pairs repeated IDs in order", () => {
  const log: PiRpcActivityEntry[] = [
    { type: "tool-call-streaming", id: "a", name: "bash", partialArgs: "{", ts: 0 },
    { type: "tool-output-streaming", toolUseId: "a", toolName: "bash", content: "working", ts: 0 },
    use("a"),
    use("a"),
    result("a"),
    result("a"),
    use("pending"),
    { type: "tool-call-streaming", id: "live", name: "bash", partialArgs: "{", ts: 2 },
  ];
  expect([...buildActivityFeedRenderPlan(log).hiddenStreamingToolIndexes]).toEqual([1, 0]);
  expect(present(log, true).rows).toMatchObject([
    { index: 2, kind: "tool-pair", expandCompletedResult: false },
    { index: 3, kind: "tool-pair", expandCompletedResult: true },
    { index: 6, kind: "entry", isPendingTool: true },
    { index: 7, kind: "entry", isPendingTool: false },
  ]);
  expect(present(log).rows[2]).toMatchObject({ isPendingTool: false });
});

it.each(["read", "READ"])(
  "keeps successful %s static and errors out of the expanded-result slot",
  (name) => {
    const log = [use("bash"), result("bash"), use("file", name)];
    expect(present([...log, result("file")]).rows).toMatchObject([
      { kind: "tool-pair", expandCompletedResult: false },
      { kind: "read-pair", toolFilePath: "example.ts" },
    ]);
    expect(present([...log, result("file", true)]).rows[1]).toMatchObject({
      kind: "tool-pair",
      isReadTool: true,
      expandCompletedResult: false,
    });
  },
);

it.each([39, 40])(
  "applies the 40-row window with %i newer entries, excluding user and hidden rows",
  (newer) => {
    const log = [
      use("a"),
      result("a"),
      ...backlog(newer),
      status("connected"),
      { type: "user-input", text: "next", ts: 2 } as const,
    ];
    expect(present(log).rows[0]).toMatchObject({
      kind: "tool-pair",
      expandCompletedResult: newer === 39,
    });
    const initial: PiRpcActivityEntry = {
      type: "initial-prompt",
      text: "Initial",
      source: "manual",
      ts: 0,
    };
    for (const entry of [initial, compact("oldest")]) {
      expect(present([entry, ...log.slice(2)]).rows[0]).toMatchObject({ collapsed: newer === 40 });
    }
    expect(present([result("unpaired")]).rows[0]).toMatchObject({ kind: "entry", collapsed: true });
  },
);

it("opens just the last ten completed replies as Markdown, apart from the forty-row window", () => {
  const log = [...Array.from({ length: 11 }, (_, i) => text(`Reply ${i}`)), ...backlog(41)];
  const { rows } = present(log);
  expect(rows[0]).toMatchObject({ kind: "entry", collapsed: true, renderMarkdown: false });
  expect(rows.slice(1, 11)).toMatchObject(
    Array.from({ length: 10 }, () => ({
      kind: "entry",
      collapsed: false,
      renderMarkdown: true,
      isStreaming: false,
    })),
  );
  expect(rows.slice(11, 12)).toMatchObject([{ collapsed: true }]);
  expect(rows.slice(12)).toMatchObject(Array.from({ length: 40 }, () => ({ collapsed: false })));
});

it("counts only completed replies toward the ten-reply window during an active turn", () => {
  const replies = Array.from({ length: 10 }, (_, i) => finalized(`Reply ${i}`));
  const live = { ...text("Latest"), assistantMessage: { finalized: false } };
  const log = [...replies, use("work"), result("work"), live];
  const completed = { isStreaming: false, renderMarkdown: true, collapsed: false };
  expect(present(log, true).rows.slice(0, 10)).toMatchObject(replies.map(() => completed));
  expect(present(log, true).rows.at(-1)).toMatchObject({
    isStreaming: true,
    renderMarkdown: false,
    collapsed: false,
  });
  const { rows } = present([...log.slice(0, -1), finalized(live.delta)], true);
  expect(rows[0]).toMatchObject({ isStreaming: false, renderMarkdown: false, collapsed: true });
  expect(rows.at(-1)).toMatchObject(completed);
});

it("uses durable completion evidence without promoting unmarked or explicitly unfinished text", () => {
  const hydrateRef = { sessionPath: "/fixture.jsonl", messageId: "saved" };
  const log = [
    text("Earlier turn without metadata"),
    { type: "user-input", text: "Next", ts: 2 } as const,
    { ...text("Saved reply"), hydrateRef },
    text("Unmarked current text"),
    { ...text("Partial"), hydrateRef, assistantMessage: { finalized: false } },
  ];
  const { rows } = present(log, true);
  expect(rows[0]).toMatchObject({ isStreaming: false, renderMarkdown: true });
  expect(rows.slice(2)).toMatchObject([
    { isStreaming: false, renderMarkdown: true },
    { isStreaming: true, renderMarkdown: false },
    { isStreaming: true, renderMarkdown: false },
  ]);
  expect(present(log).rows.at(-1)).toMatchObject({ isStreaming: false, renderMarkdown: true });
});

it("leaves current text and incomplete thinking streaming while opening only the latest completed thinking", () => {
  const log: PiRpcActivityEntry[] = [
    text("old reply"),
    { type: "user-input", text: "next", ts: 2 },
    text("live reply"),
    { type: "thinking", delta: "older", complete: true, ts: 3 },
    { type: "thinking", delta: "done", complete: true, ts: 4 },
    { type: "thinking", delta: "working", ts: 5 },
  ];
  const { rows } = present(log, true);
  expect(rows[0]).toMatchObject({ isStreaming: false, renderMarkdown: true });
  expect(rows[2]).toMatchObject({ isStreaming: true, renderMarkdown: false, collapsed: false });
  expect(rows[3]).toMatchObject({ isStreaming: false, renderMarkdown: false, collapsed: true });
  expect(rows[4]).toMatchObject({ isStreaming: false, renderMarkdown: true, collapsed: false });
  expect(rows[5]).toMatchObject({ isStreaming: true, renderMarkdown: false, collapsed: false });
  expect(present(log, true, true).rows.map(({ index }) => index)).toEqual([0, 1, 2]);
});

it("plans stale draft clears for paired/unpaired native tools and each separate protocol part", () => {
  const block =
    '```json\n{"type":"pivan-questionnaire","title":"Scope","questions":[{"id":"scope","prompt":"Scope?","options":["A"]}]}\n```';
  const log = [
    use("a", "questionnaire"),
    result("a"),
    use("b", "questionnaire"),
    text(`Before\n\n${block}\n\nBetween\n\n${block}`),
  ];
  for (const newer of [0, 3]) {
    const recent = present([...log, ...backlog(newer)]);
    expect(recent.rows[0]).toMatchObject({ kind: "questionnaire-pair", collapsed: false });
    expect(recent.rows[2]).toMatchObject({ kind: "questionnaire-protocol", collapsed: false });
    expect(recent.collapsedQuestionnaireKeys).toEqual([]);
  }
  const aged = present([...log, ...backlog(40)]);
  expect(aged.rows.slice(0, 3)).toMatchObject([
    { kind: "questionnaire-pair", collapsed: true, instanceKey: "tool:a" },
    { kind: "entry", entry: { id: "b" } },
    { kind: "questionnaire-protocol", collapsed: false },
  ]);
  expect(aged.openQuestion?.key).toBe("protocol:3:1:part:3");
  expect(aged.collapsedQuestionnaireKeys).toEqual(["tool:a", "tool:b", "protocol:3:1:part:1"]);
});

it("retains the native form and its result across both compaction limits until a newer form replaces it", () => {
  const question = {
    ...use("q", "questionnaire"),
    input: { questions: [{ id: "scope", prompt: "Scope?", options: ["A"] }] },
  };
  const pair = result("q");
  const noisy = backlog(240);
  const log = compactSessionActivity([
    question,
    pair,
    operator,
    ...noisy,
    text("x".repeat(1_000_001)),
  ]);
  expect(log.slice(0, 2)).toEqual([question, pair]);
  expect(present(log).openQuestion?.key).toBe("tool:q");
  const replaced = compactSessionActivity([...log, finalized(protocol)]);
  expect(present(replaced).openQuestion?.payload.title).toBe("Scope");
  expect(replaced.slice(0, 2).map((entry) => entry.type)).toEqual(["compact", "compact"]);
});

const scopeAnswer = "Questionnaire answers:\n- Q1 (scope): user selected: A";

it.each(["operator", "coordinator"] as const)(
  "matches the %s answer to the older form in the same reply and leaves the newer form open",
  (source) => {
    const other = protocol.replace('"id":"scope"', '"id":"layout"');
    const reply = finalized(`${protocol}\n\n${other}`);
    const answer =
      source === "operator"
        ? { ...operator, text: scopeAnswer }
        : delivery({ ...direction, decision: true, text: scopeAnswer, answers: ["Q1 (scope)"] });
    const withAnswer = [reply, answer];
    const compacted = compactSessionActivity([...withAnswer, ...backlog(220)]);
    expect(compacted[1].type).toBe("compact");
    for (const log of [withAnswer, compacted]) {
      const plan = present(log);
      expect(plan.answersByKey.get("protocol:0:1:part:0")).toBe(source);
      expect(plan.openQuestion?.key).toBe("protocol:0:1:part:2");
    }
  },
);

it("does not settle an ambiguous or incomplete answer from history", () => {
  const anotherQuestion = '{"id":"layout","label":"Layout","prompt":"Layout?","options":["A"]}';
  const twoQuestions = protocol.replace("]}]}\n", `]},${anotherQuestion}]}\n`);
  const first = finalized(protocol);
  const answer = { ...operator, text: scopeAnswer };
  for (const log of [
    [first, finalized(protocol), answer],
    [
      finalized(twoQuestions),
      { ...answer, text: `${scopeAnswer}\n\nAdditional comments:\n- Layout (layout): A` },
    ],
  ]) {
    expect(present(log).answersByKey.size).toBe(0);
    expect(present(log).openQuestion).toBeDefined();
  }
  expect(present([finalized(twoQuestions)]).openQuestion?.payload.questions).toHaveLength(2);
});

it("settles an explicitly identified reply without confusing identical open forms", () => {
  const reply = finalized(`${protocol}\n\n${protocol}`);
  const olderKey = "protocol:0:1:part:0";
  const answer = { ...operator, text: scopeAnswer, questionnaireAnswerKey: olderKey };
  const plan = present([reply, answer]);
  expect(plan.answersByKey.get(olderKey)).toBe("operator");
  expect(plan.openQuestion?.key).toBe("protocol:0:1:part:2");
});

it("does not let ordinary operator or coordinator answers settle a confirmation", () => {
  const confirmation = protocol.replace(
    '"title":"Scope"',
    '"title":"Scope","style":"confirmation"',
  );
  const log = [
    finalized(confirmation),
    { ...operator, text: scopeAnswer },
    delivery({ ...direction, decision: true, text: scopeAnswer, answers: ["Q1 (scope)"] }),
  ];
  expect(present(log).answersByKey.size).toBe(0);
  expect(present(log).openQuestion?.payload.confirmation).toBeDefined();
});

it.each(["ordinary", "confirmation", "coordinator"] as const)(
  "recognizes the %s answer even after the answer itself has compacted",
  (form) => {
    const confirmation = "Confirm a long, exact instruction: " + "details ".repeat(60).trim();
    const block =
      form === "confirmation"
        ? protocol.replace(
            '"title":"Scope"',
            `"title":"Scope","style":"confirmation","confirmMessage":${JSON.stringify(confirmation)}`,
          )
        : protocol;
    const answerText = form === "confirmation" ? confirmation : scopeAnswer;
    const decision = { ...direction, decision: true, text: answerText, answers: ["Q1 (scope): A"] };
    const answer = form === "coordinator" ? delivery(decision) : { ...operator, text: answerText };
    const question = {
      ...finalized(block),
      hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber: 5 },
    };
    expect(present([question, operator]).openQuestion?.index).toBe(0);
    const compactAnswer = compactSessionActivity([question, operator, answer, ...backlog(220)])[2];
    expect(compactAnswer.type).toBe("compact");
    for (const entry of [answer, compactAnswer]) {
      const plan = present([question, operator, entry]);
      expect(plan.openQuestion).toBeUndefined();
      expect(plan.answersByKey.get("protocol:0:1:part:0")).toBe(
        form === "coordinator" ? "coordinator" : "operator",
      );
    }
  },
);

it("does not revive an older form when its answered replacement is compacted by the body budget", () => {
  const older = finalized(protocol);
  const larger = finalized(`${protocol}\n\n${"x".repeat(1_000_001)}`);
  const log = compactSessionActivity([
    older,
    larger,
    { ...operator, text: scopeAnswer, questionnaireAnswerKey: "protocol:1:1:part:0" },
  ]);
  expect(log[0].type).toBe("text");
  expect(log[1].type).toBe("compact");
  expect(present(log).openQuestion).toBeUndefined();
  expect(present([operator, text("No forms")]).openQuestion).toBeUndefined();
});
