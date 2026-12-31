import { Activity, useState, type ComponentProps } from "react";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createPiMarkdownFileReferenceResolver } from "../features/session-interaction/domain/piMarkdown";
import {
  compactSessionActivity,
  hasOpenFormDraft,
} from "../features/session-interaction/domain/openQuestionnaire";
import type { QuestionnaireDraftsByInstance } from "../features/session-interaction/domain/questionnaire";
import {
  activityLoaded,
  messageFinalized,
  piRpcSlice,
  sessionConnecting,
  textReceived,
  toolUseEnded,
  toolUseStarted,
  turnAborted,
  turnRunning,
  userInputSent,
} from "../features/session-interaction/state/piRpcSlice";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { PiHarnessTranscript } from "../features/session-interaction/ui/PiHarnessTranscript";
import { useActivityAutoScroll } from "../features/session-interaction/hooks/useActivityAutoScroll";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { PiRpcDiffPayload } from "../types/piRpcDiff";
import {
  flushAnimationFrames,
  installClipboardMock,
  readAppCssWithImports,
  renderWithProviders,
} from "./test-utils";

type FeedProps = Partial<ComponentProps<typeof ActivityFeed>>;
const feed = (activityLog: PiRpcActivityEntry[], props?: FeedProps) => (
  <ActivityFeed activityLog={activityLog} isRunning={false} {...props} />
);
const show = (log: PiRpcActivityEntry[], props?: FeedProps) =>
  renderWithProviders(feed(log, props));
const backlog = (): Extract<PiRpcActivityEntry, { type: "compact" }>[] =>
  Array.from({ length: 40 }, (_, i) => ({
    type: "compact",
    id: `backlog-${i}`,
    title: `History ${i}`,
    originalType: "text",
    ts: 10 + i,
  }));
const tool = (
  id: string,
  name: string,
  input: unknown = { path: "example.ts", command: "echo ok" },
) => ({ type: "tool-use", id, name, input, ts: 1 }) as const;
const result = (toolUseId: string, content = "ok", isError = false) =>
  ({ type: "tool-result", toolUseId, content, isError, ts: 2 }) as const;
const stream = (id: string, name: string, partialArgs: string) =>
  ({ type: "tool-call-streaming", id, name, partialArgs, startedAt: 1, ts: 1 }) as const;
const text = (delta: string) => ({ type: "text", delta, ts: 1 }) as const;
const user = (value: string, imageCount?: number) =>
  ({
    type: "user-input",
    text: value,
    imageCount,
    ts: 1,
  }) as const;
const start = (value: string) =>
  ({
    type: "initial-prompt",
    text: value,
    source: "kanban-dispatcher",
    runId: "workflow-1",
    ts: 1,
  }) as const;
const open = (details: HTMLDetailsElement) => fireEvent.click(details.querySelector("summary")!);
function toggle(details: HTMLDetailsElement, expanded: boolean) {
  details.open = expanded;
  fireEvent(details, new Event("toggle"));
}

afterEach(() => vi.useRealTimers());

it("copies the completed assistant reply in the Cockpit feed without changing disclosure", async () => {
  const { writeText } = installClipboardMock();
  const reply = "**Try this**\n\n```sh\n  printf 'hello'\n```\n";
  const log = [start(reply), user(reply), tool("t", "bash"), result("t", reply), text(reply)];
  const view = show(log, { copyAssistantReply: true, isRunning: true });
  expect(screen.queryByRole("button", { name: /^Copy (message|code)$/ })).toBeNull();
  view.rerender(feed(log, { copyAssistantReply: true }));
  const message = screen.getByRole("button", { name: "Copy message" });
  const code = screen.getByRole("button", { name: "Copy code" });
  const disclosure = message.closest("details");
  expect(message.closest("summary")).toBe(disclosure?.querySelector("summary"));
  expect(disclosure?.open).toBe(true);
  await act(async () => {
    fireEvent.click(message);
    fireEvent.click(code);
  });
  expect(writeText.mock.calls).toEqual([[reply], ["  printf 'hello'"]]);
  for (const button of [message, code]) expect(button).toHaveClass("is-copied");
  expect(disclosure?.open).toBe(true);
  toggle(disclosure!, false);
  await act(async () => fireEvent.click(message));
  expect(disclosure?.open).toBe(false);
  expect(writeText).toHaveBeenNthCalledWith(3, reply);
  view.rerender(feed(log));
  expect(screen.queryByRole("button", { name: /^Copy (message|code)$/ })).toBeNull();
});

it("only copies the saved original once Session disclosure has the original", async () => {
  const { writeText } = installClipboardMock();
  const preview = { ...backlog()[0], detail: "retained preview" };
  const original = "**Saved original**\n\n```\n  echo saved\n```";
  const props = { copyAssistantReply: true };
  const view = show([preview], props);
  expect(screen.getByText("retained preview")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Copy message" })).toBeNull();
  view.rerender(feed([{ ...preview, hydratedEntry: text(original) }], props));
  fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
  expect(writeText).toHaveBeenCalledExactlyOnceWith(original);
  expect(await screen.findByText("Copied")).toBeVisible();
});

it.each([1, 2])("shows %i attached images once beside unchanged message text", (count) => {
  const { container } = show([user("Original prompt", count)]);
  expect(
    screen
      .getByText(`${count} ${count === 1 ? "image" : "images"} attached`)
      .closest(".pi-entry-user"),
  ).toHaveTextContent("Original prompt");
  expect(container.querySelectorAll(".pi-entry-image-count")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Copy prompt" })).toBeNull();
});

it.each([undefined, 0, -1, 1.5, NaN, Infinity])(
  "does not invent image metadata for %s",
  (count) => {
    const { container } = show([user("Legacy text", count)]);
    expect(screen.getByText("Legacy text")).toBeVisible();
    expect(container.querySelector(".pi-entry-image-count")).toBeNull();
  },
);

it.each(["1 image attached", "2 images attached"])(
  "keeps literal image-only text once: %s",
  (label) => {
    const { container } = show([user(label)]);
    expect(screen.getAllByText(label)).toHaveLength(1);
    expect(container.querySelector(".pi-entry-image-count")).toBeNull();
  },
);

it("routes only resolved file references and safe links to Session", () => {
  const onOpenMarkdownLink = vi.fn();
  const pr = "https://github.com/o/r/pull/64";
  show(
    [
      text(
        `checklist.md unknown.md [safe](https://example.com) [unsafe](javascript:alert(1)) ${pr}.`,
      ),
    ],
    {
      onOpenMarkdownLink,
      resolveFileReference: createPiMarkdownFileReferenceResolver(["/workspace/task/checklist.md"]),
    },
  );
  for (const name of ["checklist.md", "safe", pr])
    fireEvent.click(screen.getByRole("button", { name }));
  expect(onOpenMarkdownLink.mock.calls).toEqual([
    ["/workspace/task/checklist.md"],
    ["https://example.com"],
    [pr],
  ]);
  expect(screen.queryByRole("button", { name: /unknown.md|unsafe/ })).toBeNull();
  expect(screen.getByText("unsafe").tagName).toBe("SPAN");
});

it("keeps route indicators trailing and shows live state without elapsed timers", () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const tools: PiRpcActivityEntry[] = [
    stream("stream", "bash", '{"command":"echo start'),
    ...["bash", "read", "edit", "write", "custom-tool"].map((name) => ({
      ...tool(`run-${name}`, name),
      startedAt: name === "custom-tool" ? -617_000 : 5_000,
    })),
    {
      type: "tool-output-streaming",
      toolUseId: "live",
      toolName: "bash",
      content: "working output",
      startedAt: 100,
      ts: 8,
    },
    tool("ok", "bash"),
    result("ok"),
    tool("bad", "edit"),
    result("bad", "oldText not found", true),
  ];
  const { container, unmount } = show(tools, { isRunning: true });
  const toolRouteWording = [
    ["streaming arguments", "streaming", 2],
    ["executing", "running", 5],
    ["completed successfully", "done", 1],
    ["completed with error", "error", 1],
  ] as const;
  for (const [label, value, count] of toolRouteWording) {
    const indicators = screen.getAllByLabelText(`Tool route: ${label}`);
    expect(indicators).toHaveLength(count);
    for (const indicator of indicators) {
      expect(indicator).toHaveTextContent(value);
      if (indicator === indicators[0] || label !== "streaming arguments") {
        expect(indicator).toHaveClass("pi-tool-route-slot");
        expect(indicator.closest("summary")).toHaveClass("pi-tool-summary-has-route");
        expect(indicator.closest("summary")?.lastElementChild).toBe(indicator);
      }
    }
  }
  expect(screen.getByText("working output")).toBeVisible();
  act(() => vi.advanceTimersByTime(627_000));
  expect(screen.getAllByLabelText("Tool route: executing")).toHaveLength(5);
  expect(screen.queryByLabelText("Tool route: missing terminal result")).toBeNull();
  expect(
    screen.getByLabelText("Tool route: completed with error").closest("summary"),
  ).not.toHaveTextContent("editing…");
  expect(container).not.toHaveTextContent("⏱");
  expect(container.querySelector(".pi-entry-status")).toBeNull();
  unmount();
  expect(show(tools, { isRunning: true }).container).not.toHaveTextContent("⏱");
});

it("matches the ActivityFeed status table and hides routine compaction chatter", () => {
  const chatter = "Compacting context...";
  const failure = "Compaction failed; manual recovery required";
  const outcome = "Context compacted";
  show([
    { type: "status", status: chatter, ts: 1 },
    { type: "status", status: failure, ts: 2 },
    { type: "status", status: outcome, ts: 3 },
    { type: "compact", id: "history", originalType: "status", title: outcome, ts: 4 },
  ]);
  expect(screen.queryByText(chatter)).toBeNull();
  expect(screen.getByText(failure)).toBeVisible();
  expect(screen.getAllByText(outcome)).toHaveLength(2);
});

it("bounds a long initial prompt summary and opens the original as Markdown", () => {
  const prompt =
    "# Task prompt\n\nUse **verbatim** [a link](https://example.com).\n\n```\nconst x = 1;\n```";
  const { container } = show([start(prompt), ...backlog()]);
  const details = container.querySelector<HTMLDetailsElement>(".pi-entry-initial-prompt")!;
  const summary = details.querySelector("summary")!;
  expect(summary).toHaveTextContent(
    `Initial prompt${prompt.split("\n").length} lines · ${prompt.length} chars`,
  );
  expect(summary).not.toHaveTextContent("verbatim");
  expect(details.open).toBe(false);
  expect(details.querySelector(".pi-initial-prompt-body")).toBeNull();
  open(details);
  expect(details.querySelector(".pi-initial-prompt-body > .pi-entry-markdown")).not.toBeNull();
  expect(details.querySelector(".pi-initial-prompt-body > .pi-entry-pre")).toBeNull();
  expect(screen.getByRole("heading", { level: 3, name: "Task prompt" })).toBeVisible();
  expect(screen.getByText("a link")).toHaveClass("pi-markdown-link-button");
  expect(details.querySelector(".pi-entry-markdown-code")).toHaveTextContent("const x = 1;");
  expect(details).toHaveTextContent("Kanban dispatcher prompt sent to Pi RPC · workflow-1");
  expect(screen.queryByRole("button", { name: "Copy prompt" })).toBeNull();
});

it("switches text and thinking between Markdown and raw output without interpreting literal markers", () => {
  const thinking = (delta: string, complete = false) =>
    ({ type: "thinking", delta, complete, ts: 3 }) as const;
  const quote = "> **Quote**\n> - item";
  const log = [
    text(quote),
    user("next"),
    text(quote),
    thinking("<!-- —>\n**done thinking**", true),
    thinking("still thinking"),
  ];
  const { container, rerender } = show(log, { isRunning: true });
  expect(container.querySelectorAll("blockquote")).toHaveLength(1);
  expect(
    [...container.querySelectorAll(".pi-entry-pre")].map((entry) => entry.textContent),
  ).toEqual([quote, "still thinking"]);
  expect(screen.getByText("done thinking").tagName).toBe("STRONG");
  expect(container).toHaveTextContent("<!-- —>");
  rerender(feed(log));
  expect(container.querySelectorAll("blockquote")).toHaveLength(2);
  expect(screen.queryByText("done thinking")).toBeNull();
  open(container.querySelector<HTMLDetailsElement>("details.pi-entry-thinking")!);
  expect(screen.getByText(/done thinking/)).toBeVisible();
  expect(screen.getByText("still thinking")).toBeVisible();
});

it("keeps three finalized replies formatted while later tools and replies run", async () => {
  const { writeText } = installClipboardMock();
  const sessionId = "markdown";
  let state = piRpcSlice.reducer(undefined, sessionConnecting(sessionId));
  const [emphasis, listAndLink, table, latest] = [
    "**First decision**",
    "- [Second reference](https://example.com)",
    "| Third result |\n| --- |\n| Ready |",
    "**Latest decision**",
  ];
  const props = () => ({
    isRunning: state.sessions[sessionId].isRunning,
    copyAssistantReply: true,
  });
  const log = () => state.sessions[sessionId].activityLog;
  const view = show(log(), props());
  const send = (...actions: Parameters<typeof piRpcSlice.reducer>[1][]) => {
    state = actions.reduce(piRpcSlice.reducer, state);
    view.rerender(feed(log(), props()));
  };
  const streamText = (delta: string) => textReceived({ sessionId, delta });
  const finish = (text: string, messageId: string) =>
    messageFinalized({ sessionId, text, messageId });
  const startTool = (id: string) => toolUseStarted({ sessionId, id, name: "bash", input: {} });
  const endTool = (toolUseId: string) =>
    toolUseEnded({ sessionId, toolUseId, content: "ok", isError: false });
  const formatting = () => ({
    emphasis: Boolean(screen.queryByText("First decision", { selector: "strong" })),
    listLink: Boolean(
      screen.queryByRole("listitem") && screen.queryByRole("button", { name: "Second reference" }),
    ),
    table: Boolean(screen.queryByRole("cell", { name: "Ready" })),
  });
  const formatted = { emphasis: true, listLink: true, table: true };

  send(activityLoaded({ sessionId, entries: [user("Original request"), text("**Saved reply**")] }));
  send(turnRunning(sessionId));
  send(streamText(emphasis), finish(emphasis, "m1"), startTool("first"), endTool("first"));
  send(streamText(listAndLink), finish(listAndLink, "m2"), startTool("second"), endTool("second"));
  send(streamText(table), finish(table, "m3"));
  const before = formatting();
  send(startTool("later"));
  expect(screen.getByLabelText("Tool route: executing")).toBeVisible();
  const duringTool = formatting();
  send(endTool("later"), streamText(latest));
  expect(screen.getByText(latest, { selector: "pre" })).toBeVisible();
  expect({ before, duringTool, duringStream: formatting() }).toEqual({
    before: formatted,
    duringTool: formatted,
    duringStream: formatted,
  });
  expect(screen.getByText("Saved reply", { selector: "strong" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Copy message" })).toHaveLength(4);
  const firstReply = screen.getByText("First decision", { selector: "strong" }).closest("details")!;
  fireEvent.click(within(firstReply).getByRole("button", { name: "Copy message" }));
  expect(writeText).toHaveBeenCalledExactlyOnceWith(emphasis);
  expect(await screen.findByText("Copied")).toBeVisible();
  send(finish(latest, "m4"));
  expect(formatting()).toEqual(formatted);
  expect(screen.getByText("Latest decision", { selector: "strong" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Copy message" })).toHaveLength(5);

  send(userInputSent({ sessionId, text: "Next request" }), turnRunning(sessionId));
  send(streamText("**Interrupted reply**"));
  expect(formatting()).toEqual(formatted);
  expect(screen.getByText("**Interrupted reply**", { selector: "pre" })).toBeVisible();
  send(turnAborted(sessionId));
  expect(formatting()).toEqual(formatted);
  expect(screen.getByText("Latest decision", { selector: "strong" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Copy message" })).toHaveLength(5);
});

it("renders loose Markdown lists without falling back to a code block", () => {
  const { container } = show([
    text("- **Advanced memory**\n\n  - Open memory file\n  - Reveal in Finder"),
  ]);
  const body = container.querySelector(".pi-entry-markdown")!;
  expect(body.querySelectorAll("li")).toHaveLength(3);
  expect(body.querySelector("pre")).toBeNull();
  const css = readAppCssWithImports();
  expect(css).toMatch(/\.pi-entry-markdown\s*\{[^}]*white-space:\s*normal;/);
  expect(css).toMatch(/\.pi-entry-markdown li > p:first-child\s*\{[^}]*display:\s*inline;/);
});

const scopeQuestion = {
  id: "scope",
  label: "Scope",
  prompt: "What should be included?",
  options: [{ value: "a", label: "Answer A" }],
  allowOther: true,
};
const formTitle = "Epic review scope";
function protocol(overrides = {}) {
  return `~~~json\n${JSON.stringify({ type: "pivan-questionnaire", title: formTitle, questions: [scopeQuestion], ...overrides })}\n~~~`;
}
it("copies the original mixed reply and only its prose code, not the questionnaire widget", async () => {
  const { writeText } = installClipboardMock();
  const code = "  echo ready";
  const reply = `Try this first.\n\n\`\`\`sh\n${code}\n\`\`\`\n\n${protocol()}\n`;
  const log = [text(reply)];
  const view = show(log, { copyAssistantReply: true, isRunning: true });
  expect(screen.queryByRole("button", { name: /^Copy (message|code)$/ })).toBeNull();
  view.rerender(feed(log, { copyAssistantReply: true }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  });
  expect(writeText.mock.calls).toEqual([[reply], [code]]);
  expect(screen.getByRole("radio", { name: "Answer A" })).toBeVisible();
});

function questions(source: "native" | "protocol" | "repeated") {
  if (source === "native")
    return [
      tool("native-1", "questionnaire", { questions: [scopeQuestion] }),
      result("native-1", "Cannot read properties of undefined (reading 'cancelled')", true),
    ];
  const block = protocol();
  return [text(source === "repeated" ? `Before\n${block}\nBetween\n${block}` : block)];
}

it.each(["native", "protocol"] as const)(
  "opens and submits a replaced, aged %s form via accessible controls",
  (source) => {
    const onSubmitQuestionnaireAnswers = vi
      .fn<(message: string, instanceKey: string, confirmation: boolean) => boolean>()
      .mockReturnValue(true);
    const pending = tool("next", "questionnaire", { questions: [scopeQuestion] });
    const { container } = show([...questions(source), ...backlog(), pending], {
      onSubmitQuestionnaireAnswers,
    });
    const details = container.querySelector<HTMLDetailsElement>("details.pi-tool-questionnaire")!;
    expect(
      within(details.querySelector("summary")!).getByText(
        source === "native" ? "Questionnaire" : formTitle,
      ),
    ).toBeVisible();
    expect(details.open).toBe(false);
    expect(screen.queryByText(scopeQuestion.prompt)).toBeNull();
    open(details);
    const option = screen.getByRole("radio", { name: /Answer A/ });
    expect(option).toBeVisible();
    fireEvent.click(option);
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(onSubmitQuestionnaireAnswers).toHaveBeenCalledExactlyOnceWith(
      "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]",
      source === "native" ? "tool:native-1" : "protocol:0:1:part:0",
      false,
    );
    expect(details).not.toHaveTextContent(
      /pivan-questionnaire|needs answers|Pivan fallback UI is active|Native tool error|Cannot read properties of undefined/,
    );
    expect(details.querySelector(".pi-questionnaire-header")).toBeNull();
  },
);

it.each(["native", "protocol"] as const)(
  "settles a %s questionnaire only on an attributed coordinator answer",
  (source) => {
    const answerLine = "Scope (scope): user selected: Answer A [a]";
    const answer = `Questionnaire answers:\n- ${answerLine}`;
    const body = JSON.stringify({ text: answer });
    const notice = (heading: string): PiRpcActivityEntry => ({
      type: "status",
      ts: 1,
      status: `[Pivan session delivery]\n\n${heading}:\n${body}`,
    });
    function structured(decision: boolean): PiRpcActivityEntry {
      return {
        type: "status",
        ts: 1,
        status: decision
          ? "Delivery"
          : `[Pivan session delivery]\n\nOperator decision via coordinator S:\n${body}`,
        delivery: {
          inputs: [
            {
              kind: "message",
              sender: "S",
              decision,
              text: answer,
              answers: [answerLine],
              raw: body,
            },
          ],
        },
      };
    }
    const prose = "Set the scope before starting.";
    const log = source === "native" ? questions(source) : [text(`${prose}\n\n${protocol()}`)];
    const { rerender } = renderWithProviders(feed([...log, structured(false)]));
    expect(screen.getByText(scopeQuestion.prompt)).toBeVisible();
    rerender(feed([...log, user("New conversation, not an answer"), structured(true)]));
    expect(screen.getByText("Answered by coordinator")).toBeVisible();
    if (source === "protocol") expect(screen.getByText(prose)).toBeVisible();
    expect(screen.getByText("Operator decision", { exact: true })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send answers to Pi" })).not.toBeInTheDocument();
    rerender(feed([...log, notice("Operator decision via coordinator S")]));
    expect(screen.getByText("Answered by coordinator")).toBeVisible();
  },
);

it.each(["Operator decision via duty session S", "Decision from duty session S"])(
  "reads a saved Duty answer under the header %s",
  (heading) => {
    const text = "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]";
    const notice: PiRpcActivityEntry = {
      type: "status",
      ts: 1,
      status: `[Pivan session delivery]\n\n${heading}:\n${JSON.stringify({ text })}`,
    };
    renderWithProviders(feed([...questions("protocol"), notice]));
    expect(screen.getByText("Answered by Duty")).toBeVisible();
  },
);

it("retires a form after a partial Duty answer and shows the answer", () => {
  const checks = { ...scopeQuestion, id: "checks", label: "Checks" };
  const prose = "These checks need a decision before delivery.";
  const form = text(`${prose}\n\n${protocol({ questions: [scopeQuestion, checks] })}`);
  const key = "protocol:0:1:part:1";
  const answer = "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]";
  const decision: PiRpcActivityEntry = {
    type: "status",
    ts: 1,
    status: "Delivery",
    delivery: {
      inputs: [
        {
          kind: "message",
          sender: "S",
          decision: true,
          duty: true,
          text: answer,
          answers: ["Scope (scope): user selected: Answer A [a]"],
          raw: "{}",
        },
      ],
    },
  };
  const { container, rerender } = renderWithProviders(feed([form]));
  const disclosure = container.querySelector<HTMLDetailsElement>(".pi-tool-questionnaire")!;
  expect(disclosure.open).toBe(true);
  expect(screen.getByRole("button", { name: "Send answers to Pi" })).toBeInTheDocument();
  expect(hasOpenFormDraft([form], [key])).toBe(true);

  rerender(feed([form, decision]));
  expect(screen.getByText(prose)).toBeVisible();
  expect(disclosure.open).toBe(false);
  expect(screen.getByText("Partly answered by Duty")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Send answers to Pi" })).not.toBeInTheDocument();
  const shown = screen.getByRole("listitem");
  expect(shown).toHaveTextContent("user selected: Answer A");
  expect(shown).toBeVisible();
  expect(hasOpenFormDraft([form, decision], [key])).toBe(false);
  expect(hasOpenFormDraft([form, user("Something else")], [key])).toBe(false);
});

it.each([
  ["protocol", "manual"],
  ["protocol", "stale"],
  ["native", "manual"],
  ["native", "stale"],
  ["repeated", "manual"],
  ["repeated", "stale"],
] as const)(
  "keeps the active %s draft through %s collapse without retaining older drafts",
  (source, collapse) => {
    const log = questions(source);
    const clear = vi.fn();
    function Controlled({ entries }: { entries: PiRpcActivityEntry[] }) {
      const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
      return feed(entries, {
        questionnaireDrafts: drafts,
        onQuestionnaireDraftChange: (key, draft) =>
          setDrafts((value) => ({ ...value, [key]: draft })),
        onClearQuestionnaireDraft: (key) => {
          clear(key);
          setDrafts(({ [key]: _, ...rest }) => rest);
        },
      });
    }
    const { container, rerender } = renderWithProviders(<Controlled entries={log} />);
    const comments = () => screen.getAllByLabelText("Additional comments (optional)");
    const otherAnswer = () => screen.getByLabelText("Other answer for Scope");
    comments().forEach((input, i) => {
      expect(input).toHaveValue("");
      fireEvent.change(input, { target: { value: `Instance ${i} context\non two lines` } });
    });
    if (source === "protocol") {
      fireEvent.click(screen.getByLabelText("Other"));
      fireEvent.change(otherAnswer(), { target: { value: "Custom answer" } });
    }
    rerender(<Controlled entries={[...log]} />);
    comments().forEach((input, i) =>
      expect(input).toHaveValue(`Instance ${i} context\non two lines`),
    );
    if (source === "protocol") expect(otherAnswer()).toHaveValue("Custom answer");
    const outer = container.querySelector<HTMLDetailsElement>(
      source === "repeated" ? "details.pi-entry-assistant" : "details.pi-tool-questionnaire",
    )!;
    if (collapse === "manual") {
      toggle(outer, false);
      expect(outer.open).toBe(false);
    } else {
      rerender(
        <Controlled
          entries={compactSessionActivity([
            ...log,
            ...Array.from({ length: 205 }, (_, i) => ({ ...text(`History ${i}`), ts: i + 10 })),
          ])}
        />,
      );
      expect(outer.open).toBe(true);
    }
    if (!outer.open) open(outer);
    for (const widget of container.querySelectorAll<HTMLDetailsElement>(
      "details.pi-tool-questionnaire",
    )) {
      if (!widget.open) open(widget);
    }
    expect(comments()).toHaveLength(source === "repeated" ? 2 : 1);
    if (source === "repeated") expect(comments()[0]).toHaveValue("");
    else expect(clear).not.toHaveBeenCalled();
    expect(comments().at(-1)).toHaveValue(
      `Instance ${comments().length - 1} context\non two lines`,
    );
    if (source === "protocol") expect(otherAnswer()).toHaveValue("Custom answer");
  },
);

it("jumps and focuses without snapping back, and dismisses a reminder without closing the form", async () => {
  function Transcript({
    log,
    visible = true,
    queuedQuickReplyKey,
  }: {
    log: PiRpcActivityEntry[];
    visible?: boolean;
    queuedQuickReplyKey?: string;
  }) {
    const scroll = useActivityAutoScroll({ activityVersion: log, enabled: visible });
    const [dismissedQuestions, dismiss] = useState<ReadonlySet<string>>(() => new Set());
    return (
      <PiHarnessTranscript
        visible={visible}
        status="connected"
        hasModels
        scroll={scroll}
        feed={{ activityLog: log, isRunning: false, onQuickReply: () => true, queuedQuickReplyKey }}
        dismissedQuestions={dismissedQuestions}
        onDismissQuestion={(key) => dismiss((prev) => new Set(prev).add(key))}
      />
    );
  }
  const question = text(`Before\n\n${protocol()}`);
  const log = [question, ...backlog()];
  const { container, rerender } = renderWithProviders(<Transcript log={log} />);
  const viewport = container.querySelector<HTMLDivElement>(".pi-activity-feed")!;
  const form = container.querySelector<HTMLDetailsElement>(".pi-tool-questionnaire")!;
  let scrollHeight = 1000;
  Object.defineProperties(viewport, {
    scrollHeight: { get: () => scrollHeight },
    clientHeight: { value: 500 },
  });
  viewport.getBoundingClientRect = () => new DOMRect(0, 100, 500, 500);
  form.getBoundingClientRect = () => new DOMRect(0, 220 - viewport.scrollTop, 450, 180);
  await act(() => flushAnimationFrames());
  fireEvent.scroll(viewport);
  const reminder = () => screen.queryByRole("button", { name: `Open question: ${formTitle}` });
  expect(reminder()).toBeVisible();
  fireEvent.click(reminder()!);
  expect(form.getBoundingClientRect().top - viewport.getBoundingClientRect().top).toBe(48);
  expect(form.querySelector("summary")).toHaveFocus();
  expect(form).toHaveAttribute("data-jumped-to");
  fireEvent.scroll(viewport);
  expect(reminder()).toBeNull();
  scrollHeight = 1250;
  const updated = [...log, text("Activity arriving after the jump")];
  rerender(<Transcript log={updated} />);
  await act(() => flushAnimationFrames());
  expect(viewport.scrollTop).toBe(72);
  fireEvent.wheel(viewport, { deltaY: 400 });
  viewport.scrollTop = 750;
  fireEvent.scroll(viewport);
  expect(reminder()).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss open question" }));
  expect(reminder()).toBeNull();
  expect(form.open).toBe(true);
  rerender(
    <Transcript
      log={[...updated, text(protocol({ title: "Replacement question" })), ...backlog()]}
    />,
  );
  const replacement = [
    ...container.querySelectorAll<HTMLDetailsElement>(".pi-tool-questionnaire"),
  ].at(-1)!;
  replacement.getBoundingClientRect = () => new DOMRect(0, -300, 450, 180);
  fireEvent.scroll(viewport);
  expect(screen.getByRole("button", { name: "Open question: Replacement question" })).toBeVisible();
  const replies =
    '```json\n{"type":"pivan-replies","replies":["Shorten it","Remove the section"]}\n```';
  const withReplies = [...updated, { ...text(replies), traceId: "quick" }];
  rerender(<Transcript log={withReplies} />);
  const row = container.querySelector<HTMLDivElement>(".pi-quick-replies")!;
  row.getBoundingClientRect = () => new DOMRect(0, -180, 400, 40);
  fireEvent.scroll(viewport);
  const quickReminder = () =>
    screen.queryByRole("button", { name: "Open question: Shorten it / Remove the section" });
  expect(quickReminder()).toBeVisible();
  rerender(<Transcript log={withReplies} queuedQuickReplyKey="protocol:quick:part:0" />);
  expect(quickReminder()).toBeNull();
  rerender(<Transcript log={withReplies} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Open question: Shorten it / Remove the section" }),
  );
  expect(screen.getByRole("button", { name: "Shorten it" })).toHaveFocus();
  expect(row).toHaveAttribute("data-jumped-to");
  rerender(<Transcript log={[...withReplies, user("I'll do it myself.")]} />);
  expect(quickReminder()).toBeNull();
  expect(screen.getByRole("button", { name: "Shorten it" })).toBeDisabled();
  rerender(<Transcript log={updated} visible={false} />);
  expect(screen.queryByRole("button", { name: /Open question:/ })).toBeNull();
});

it("renders one quick reply in place of its JSON block", () => {
  const { container } = show(
    [
      text(
        'Start Docker.\n\n```json\n{"type":"pivan-replies","replies":["Docker is running"]}\n```',
      ),
    ],
    { onQuickReply: () => true },
  );
  const row = container.querySelector<HTMLElement>(".pi-quick-replies")!;
  const button = within(row).getByRole("button", { name: "Docker is running" });
  expect(within(row).getAllByRole("button")).toEqual([button]);
  expect(button).toBeEnabled();
  expect(screen.getByText("Start Docker.")).toBeVisible();
  expect(screen.queryByText(/pivan-replies/)).not.toBeInTheDocument();
});

it.each([false, true])(
  "routes confirmation without hiding neighboring Markdown (mixed: %s)",
  (mixed) => {
    const onSubmitQuestionnaireAnswers = vi
      .fn<(message: string, instanceKey: string, confirmation: boolean) => boolean>()
      .mockReturnValue(true);
    const confirmMessage = "Confirmation: create the task ticket as drafted.";
    const block = protocol({
      title: mixed ? formTitle : undefined,
      style: "confirmation",
      confirmLabel: "Confirm",
      confirmMessage,
      questions: [{ ...scopeQuestion, prompt: "Create the task ticket as drafted?" }],
    });
    const delta = mixed
      ? `## Final draft summary\n\n- **Goal:** Keep the draft visible.\n\n${block}\n\nAfter confirmation, create the canonical task files.`
      : block;
    const { container } = show([text(delta)], { onSubmitQuestionnaireAnswers });
    const summary = container.querySelector<HTMLElement>("details.pi-tool-questionnaire summary")!;
    expect(within(summary).getByText(mixed ? formTitle : "Confirmation")).toBeVisible();
    expect(within(summary).getByText("confirm or comment")).toBeVisible();
    expect(screen.getByText("Create the task ticket as drafted?")).toBeVisible();
    expect(container).toHaveTextContent("Comment does not confirm.");
    expect(container).not.toHaveTextContent(/pivan-questionnaire/);
    if (mixed) {
      expect(screen.getByRole("heading", { name: "Final draft summary" })).toBeVisible();
      expect(container).toHaveTextContent("Keep the draft visible.");
      expect(container).toHaveTextContent("After confirmation, create the canonical task files.");
    }
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmitQuestionnaireAnswers).toHaveBeenCalledExactlyOnceWith(
      confirmMessage,
      mixed ? "protocol:0:1:part:1" : "protocol:0:1:part:0",
      true,
    );
  },
);

it("renders decoupled Markdown prose above a brief ordinary questionnaire, submits answers and clears when stale", () => {
  const onSubmitQuestionnaireAnswers = vi
    .fn<(message: string, instanceKey: string, confirmation: boolean) => boolean>()
    .mockReturnValue(true);
  const clear = vi.fn();
  const block = protocol({
    questions: [
      {
        id: "candidates",
        label: "Candidates",
        prompt: "Which candidates should be removed?",
        multiSelect: true,
        options: [
          {
            value: "legacy-helper",
            label: "Legacy helper",
            description: "Unused since the parser migration.",
          },
          { value: "unused-barrel", label: "Unused barrel" },
        ],
        allowOther: true,
      },
    ],
  });
  const prose = [
    "## Dormant-code findings",
    "",
    "- **Legacy helper:** zero callers across `src/` and `src-tauri/`.",
    "- **Recommendation:** remove **Legacy helper** now; keep **Unused barrel** if external scripts import it.",
  ].join("\n");
  const entry = text(`${prose}\n\n${block}`);

  function Controlled({ entries }: { entries: PiRpcActivityEntry[] }) {
    const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
    return feed(entries, {
      onSubmitQuestionnaireAnswers,
      questionnaireDrafts: drafts,
      onQuestionnaireDraftChange: (key, draft) => setDrafts((prev) => ({ ...prev, [key]: draft })),
      onClearQuestionnaireDraft: (key) => {
        clear(key);
        setDrafts(({ [key]: _, ...rest }) => rest);
      },
    });
  }

  const { container, rerender } = renderWithProviders(<Controlled entries={[entry]} />);
  const heading = screen.getByRole("heading", { name: "Dormant-code findings" });
  const widget = container.querySelector<HTMLDetailsElement>("details.pi-tool-questionnaire")!;
  expect(heading).toBeVisible();
  expect(widget.open).toBe(true);
  expect(within(widget.querySelector("summary")!).getByText(formTitle)).toBeVisible();
  expect(heading.compareDocumentPosition(widget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(container).toHaveTextContent("Unused since the parser migration.");
  expect(container).not.toHaveTextContent(/pivan-questionnaire/);

  fireEvent.click(screen.getByRole("checkbox", { name: /Legacy helper/ }));
  fireEvent.change(screen.getByLabelText("Additional comments (optional)"), {
    target: { value: "Keep barrel for one more cycle." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
  expect(onSubmitQuestionnaireAnswers).toHaveBeenCalledExactlyOnceWith(
    "Questionnaire answers:\n- Candidates (candidates):\n  - user selected: Legacy helper [legacy-helper]\n\nAdditional comments:\nKeep barrel for one more cycle.",
    "protocol:0:1:part:1",
    false,
  );

  rerender(
    <Controlled
      entries={[
        entry,
        user(
          "Questionnaire answers:\n- Candidates (candidates):\n  - user selected: Legacy helper [legacy-helper]",
        ),
        ...backlog(),
      ]}
    />,
  );
  const outer = container.querySelector<HTMLDetailsElement>("details.pi-entry-assistant")!;
  expect(outer.open).toBe(false);
  expect(clear).toHaveBeenCalledWith("protocol:0:1:part:1");
  open(outer);
  for (const details of container.querySelectorAll<HTMLDetailsElement>(
    "details.pi-tool-questionnaire",
  )) {
    if (!details.open) open(details);
  }
  expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue("");
});

it("renders prose above a protocol-tagged questionnaire fence and submits the existing answers text", () => {
  const onSubmitQuestionnaireAnswers = vi
    .fn<(message: string, instanceKey: string, confirmation: boolean) => boolean>()
    .mockReturnValue(true);
  const block = `\`\`\`pivan-questionnaire\n${JSON.stringify({ type: "pivan-questionnaire", questions: [scopeQuestion] })}\n\`\`\``;
  const { container } = show([text(`## Scope check\n\nPick one option below.\n\n${block}`)], {
    onSubmitQuestionnaireAnswers,
  });
  const heading = screen.getByRole("heading", { name: "Scope check" });
  const widget = container.querySelector<HTMLDetailsElement>("details.pi-tool-questionnaire")!;
  expect(heading).toBeVisible();
  expect(widget.open).toBe(true);
  expect(container).not.toHaveTextContent(/pivan-questionnaire/);
  fireEvent.click(screen.getByRole("radio", { name: /Answer A/ }));
  fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
  expect(onSubmitQuestionnaireAnswers).toHaveBeenCalledExactlyOnceWith(
    "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]",
    "protocol:0:1:part:1",
    false,
  );
});

it.each([
  ["src/App.tsx", "", "1 line · 17 chars"],
  ["/ws/epics/E0007/plan.md", "# plan\nlarge content", "2 lines · 20 chars"],
])("shows a static read of %s without mounting the file body", (path, content, resultMeta) => {
  const { container } = show([
    tool("read", "read", { path }),
    { ...result("read", content), resultMeta },
  ]);
  const row = container.querySelector<HTMLElement>(".pi-tool-read.pi-read-row")!;
  expect(screen.getAllByText(path)).toHaveLength(1);
  expect(screen.getAllByText(resultMeta)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Open read file" })).toBeVisible();
  expect(
    container.querySelector(
      "details, summary, [aria-expanded], .pi-entry-body, [data-testid='pi-code-preview']",
    ),
  ).toBeNull();
  fireEvent.click(row);
  expect(container).not.toHaveTextContent("large content");
});

const hunk = {
  path: "src/App.tsx",
  beforeStartLine: 1,
  beforeEndLine: 1,
  afterStartLine: 1,
  afterEndLine: 1,
  oldText: "old",
  newText: "new",
};
const diff = (before: string, after: string, hunks = [hunk]): PiRpcDiffPayload => ({
  before,
  after,
  hunks,
  source: "pi-rpc-tool-result-diff",
});

it.each(["pending edit", "standalone result"])(
  "mounts a collapsed %s diff only when opened",
  (kind) => {
    const pending = kind === "pending edit";
    const entry: PiRpcActivityEntry = pending
      ? tool("edit-pending", "edit", { path: hunk.path, oldText: "old", newText: "new" })
      : {
          ...result("standalone"),
          toolName: "edit",
          filePath: hunk.path,
          diffPayload: diff("old", "new"),
        };
    const { container } = show([entry], { isRunning: pending });
    expect(container).toHaveTextContent(hunk.path);
    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(screen.queryByTestId("pi-static-diff")).toBeNull();
    open(details);
    expect(screen.getByTestId("pi-static-diff")).toHaveAttribute("data-language", "typescript");
    expect(screen.getByTestId("pi-static-diff")).toHaveTextContent(/old.*new/);
  },
);

const fullFile = (line: string) =>
  Array.from({ length: 120 }, (_, i) => (i === 59 ? line : `line ${i + 1}`)).join("\n");
it.each([
  ["write", "", "const x = 1;", [], "pi-code-preview"],
  [
    "edit",
    fullFile("old"),
    fullFile("new"),
    [
      {
        ...hunk,
        path: "example.ts",
        beforeStartLine: 60,
        beforeEndLine: 60,
        afterStartLine: 60,
        afterEndLine: 60,
        matchStatus: "exact" as const,
      },
    ],
    "pi-static-diff",
  ],
  ["write", "const value = 8;", "const value = 9;", [], "pi-static-diff"],
] as const)(
  "renders %s with the right preview and inspection route (%#)",
  (name, before, after, hunks, preview) => {
    const onInspectTool = vi.fn();
    const input =
      name === "edit"
        ? { path: "example.ts", oldText: "old", newText: "new" }
        : { path: "example.ts", content: after };
    const { container } = show(
      [
        tool("file", name, input),
        { ...result("file"), diffPayload: { ...diff(before, after, [...hunks]), toolName: name } },
      ],
      { onInspectTool },
    );
    expect(container.querySelector("details.pi-tool-entry")).toHaveAttribute("open");
    const shown = screen.getByTestId(preview);
    for (const value of hunks.length
      ? ["@@ -60 +60 @@", "old", "new"]
      : [before, after].filter(Boolean)) {
      expect(shown).toHaveTextContent(value);
    }
    if (preview === "pi-static-diff") expect(shown).toHaveAttribute("data-language", "typescript");
    expect(
      screen.queryByTestId(preview === "pi-code-preview" ? "pi-static-diff" : "pi-code-preview"),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Tool route: completed successfully. Inspect tool call in AI Trace",
      }),
    );
    expect(onInspectTool).toHaveBeenCalledExactlyOnceWith("file");
  },
);

it.each(["edit", "write"])("shows %s fallback previews without inventing diff history", (name) => {
  const input =
    name === "edit"
      ? { path: "example.ts", edits: [{ oldText: "old fallback", newText: "new fallback" }] }
      : { path: "example.ts", content: "new fallback" };
  const { container } = show([
    tool("file", name, input),
    result("file", "file operation failed", true),
  ]);
  expect(container.querySelector("details.pi-tool-entry")).toHaveClass("pi-tool-error");
  expect(
    screen.getByTestId(name === "edit" ? "pi-static-diff" : "pi-code-preview"),
  ).toHaveTextContent("new fallback");
  expect(screen.getByLabelText("Tool route: completed with error")).toBeVisible();
});

it("keeps the finished Bash command summary while lazily mounting older output", () => {
  const command = "npm test -- --runInBand";
  const { container } = show([
    stream("bash", "bash", JSON.stringify({ command })),
    tool("bash", "bash", { command }),
    result("bash", "ok\ndone"),
    tool("read", "read"),
    result("read"),
  ]);
  const details = container.querySelector<HTMLDetailsElement>("details.pi-tool-bash")!;
  expect(details.querySelector("summary")).toHaveTextContent(command);
  expect(details.querySelector("summary")).toHaveTextContent("2 lines · 7 chars");
  expect(screen.queryByLabelText("Tool route: streaming arguments")).toBeNull();
  expect(details.open).toBe(false);
  expect(details.querySelector(".pi-bash-command")).toBeNull();
  open(details);
  expect(details.querySelector(".pi-bash-command")).toHaveTextContent(`$ ${command}`);
  expect(details.textContent).toContain("ok\ndone");
});

it.each([
  ["bash", '{"command":"npm test', "$ npm test", ".pi-bash-command", "streaming…"],
  [
    "write",
    '{"path":"src/new.ts","content":"const x = 1;',
    "const x = 1;",
    "[data-testid='pi-code-preview']",
    "src/new.ts",
  ],
  [
    "edit",
    '{"path":"src/App.tsx","oldText":"old","newText":"new',
    "-old1+new",
    "[data-testid='pi-static-diff']",
    "src/App.tsx1 edit",
  ],
])(
  "renders partial %s arguments in the specialized preview",
  (name, args, preview, selector, summary) => {
    const { container } = show([stream("pending", name, args)], { isRunning: true });
    const row = container.querySelector(`.pi-tool-${name}`)!;
    expect(row).toHaveTextContent(summary);
    expect(row.querySelector(selector)?.textContent?.replace(/\s+/g, "")).toContain(
      preview.replace(/\s+/g, ""),
    );
  },
);

it.each([
  ["recent with ref", "text", true, true],
  ["old with ref", "text", false, true],
  ["old assistant", "text", false, false],
  ["old initial prompt", "initial-prompt", false, false],
  ["old user input", "user-input", false, false],
] as const)(
  "routes compact hydration and clears its body: %s",
  (_label, originalType, recent, ref) => {
    const onHydrateCompactEntry = vi.fn();
    const marker: PiRpcActivityEntry = {
      type: "compact",
      id: "compact",
      title: "Assistant",
      detail: "short preview",
      originalType,
      ts: 1,
      hydrateRef: ref
        ? { sessionPath: "/tmp/session.jsonl", lineNumber: 1, messageId: "m1" }
        : undefined,
    };
    show(recent ? [marker] : [marker, user("next turn"), ...backlog()], {
      onHydrateCompactEntry,
      canHydrateCompactEntry: () => true,
    });
    const details = screen.getByText("Assistant").closest("details")!;
    const body = () => details.querySelector(".pi-compact-hydration-body");
    expect(details.open).toBe(recent);
    if (!recent) {
      expect(body()).toBeNull();
      expect(screen.getByText("short preview")).toBeVisible();
      expect(onHydrateCompactEntry).not.toHaveBeenCalled();
      toggle(details, true);
    }
    if (ref) fireEvent.click(within(details).getByText("Expand original"));
    expect(onHydrateCompactEntry).toHaveBeenCalledWith("compact");
    expect(body()).not.toBeNull();
    expect(screen.queryByText("Original content unavailable.")).toBeNull();
    toggle(details, false);
    expect(body()).toBeNull();
  },
);

it("releases a loaded compact original when the mounted transcript hides", () => {
  const onReleaseCompactEntry = vi.fn();
  const log: PiRpcActivityEntry[] = [
    {
      type: "compact",
      id: "thinking:retained",
      title: "Retained thinking",
      detail: "preview",
      originalType: "thinking",
      ts: 1,
      hydrateStatus: "loaded",
      hydratedEntry: { type: "thinking", delta: "full thinking", ts: 1, complete: true },
    },
  ];
  const transcript = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>{feed(log, { onReleaseCompactEntry })}</Activity>
  );
  const { rerender } = renderWithProviders(transcript("visible"));
  const details = screen.getByText("Retained thinking").closest("details")!;
  toggle(details, true);
  expect(screen.getByText("full thinking")).toBeVisible();
  onReleaseCompactEntry.mockClear();
  rerender(transcript("hidden"));
  expect(details).not.toBeVisible();
  expect(onReleaseCompactEntry).toHaveBeenCalledExactlyOnceWith("thinking:retained");
});

it.each(["", "Two choices are open.\n\n"])(
  "closes a form answered in words: collapsed, nothing to send and no mark on screen (%j)",
  (prose) => {
    const form = { ...text(`${prose}${protocol()}`), traceId: "asked" };
    const view = show([form]);
    const details = () =>
      view.container.querySelector<HTMLDetailsElement>(".pi-tool-questionnaire")!;
    expect(details().open).toBe(true);
    view.rerender(
      feed([
        form,
        user("yes to all"),
        { ...text("Done.\n<!-- pivan-answered: scope -->"), traceId: "accepted" },
      ]),
    );
    expect(details().open).toBe(false);
    const summary = within(details().querySelector("summary")!);
    expect(summary.getByText(formTitle)).toBeVisible();
    expect(summary.getByText("Answered in chat")).toBeVisible();
    if (prose) expect(screen.getByText("Two choices are open.")).toBeVisible();
    open(details());
    toggle(details(), true);
    expect(within(details()).queryByRole("button", { name: /send|submit/i })).toBeNull();
    expect(within(details()).queryByRole("radio")).toBeNull();
    expect(view.container).toHaveTextContent("Done.");
    expect(view.container).not.toHaveTextContent("pivan-answered");
  },
);
