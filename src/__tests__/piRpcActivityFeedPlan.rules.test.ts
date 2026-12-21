import { expect, it } from "vitest";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import type { PiRpcActivityEntry } from "../shared/piActivity";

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
    '```json\n{"type":"repohub-questionnaire","title":"Scope","questions":[{"id":"scope","prompt":"Scope?","options":["A"]}]}\n```';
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
    { kind: "questionnaire-protocol", collapsed: true },
  ]);
  expect(aged.collapsedQuestionnaireKeys).toEqual([
    "tool:a",
    "tool:b",
    "protocol:3:1:part:1",
    "protocol:3:1:part:3",
  ]);
});
