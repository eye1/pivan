import { Activity, useState } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { createTestStore } from "./factories/index";
import piMarkdownTables from "./fixtures/piMarkdownTables.md?raw";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { createPiMarkdownFileReferenceResolver } from "../features/session-interaction/domain/piMarkdown";
import { buildActivityFeedRenderPlan } from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { QuestionnaireDraftsByInstance } from "../features/session-interaction/domain/questionnaire";
import {
  flushAnimationFrames,
  installResizeObserverMock,
  readAppCssWithImports,
  renderWithProviders,
} from "./test-utils";

const appCssSource = readAppCssWithImports();

function renderFeed(
  activityLog: PiRpcActivityEntry[],
  isRunning = false,
  onOpenMarkdownLink?: (href: string | undefined) => void,
  onSubmitQuestionnaireAnswers?: (message: string) => void,
  onHydrateCompactEntry?: (compactId: string) => void,
  resolveFileReference?: (token: string) => string | null | undefined,
  onReleaseCompactEntry?: (compactId: string) => void,
  canHydrateCompactEntry?: (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) => boolean,
) {
  const store = createTestStore();
  return renderWithProviders(
    <ActivityFeed
      activityLog={activityLog}
      isRunning={isRunning}
      onOpenMarkdownLink={onOpenMarkdownLink}
      onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
      onHydrateCompactEntry={onHydrateCompactEntry}
      resolveFileReference={resolveFileReference}
      onReleaseCompactEntry={onReleaseCompactEntry}
      canHydrateCompactEntry={canHydrateCompactEntry}
    />,
    { store },
  );
}

function appendLaterCompactEntries(log: PiRpcActivityEntry[], count: number, startTs = 10) {
  for (let i = 1; i <= count; i += 1) {
    log.push({
      type: "compact",
      id: `later-${i}`,
      title: `Later entry ${i}`,
      originalType: "text",
      ts: startTs + i,
    });
  }
}

const scopeQuestion = {
  id: "scope",
  label: "Scope",
  prompt: "What should be included?",
  options: [{ value: "a", label: "Answer A" }],
  allowOther: true,
};
const commentsLabel = "Additional comments (optional)";
const answerLabel = "Other answer for Scope";

function standaloneQuestionnaire(overrides: Record<string, unknown> = {}) {
  const payload = {
    type: "pivan-questionnaire",
    title: "Hidden protocol title",
    questions: [scopeQuestion],
    ...overrides,
  };
  return `~~~json\n${JSON.stringify(payload)}\n~~~`;
}

function questionEntries(source: "native" | "protocol" | "legacy"): PiRpcActivityEntry[] {
  if (source === "native")
    return [
      {
        type: "tool-use",
        id: "native-1",
        name: "questionnaire",
        input: { questions: [scopeQuestion] },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "native-1",
        toolName: "questionnaire",
        content: "Cannot read properties of undefined (reading 'cancelled')",
        isError: true,
        ts: 2,
      },
    ];
  const block =
    source === "legacy"
      ? standaloneQuestionnaire({ type: "repohub-questionnaire" })
      : standaloneQuestionnaire();
  return [
    {
      type: "text",
      delta: source === "legacy" ? `Before\n${block}\nBetween\n${block}` : block,
      ts: 1,
    },
  ];
}

function renderDraftFeed(log: PiRpcActivityEntry[]) {
  const clearDraft = vi.fn();
  function Controlled({ activityLog }: { activityLog: PiRpcActivityEntry[] }) {
    const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
    return (
      <ActivityFeed
        activityLog={activityLog}
        isRunning={false}
        questionnaireDrafts={drafts}
        onQuestionnaireDraftChange={(key, draft) =>
          setDrafts((value) => ({ ...value, [key]: draft }))
        }
        onClearQuestionnaireDraft={(key) => {
          clearDraft(key);
          setDrafts((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
        }}
      />
    );
  }
  const view = renderWithProviders(<Controlled activityLog={log} />, { store: createTestStore() });
  return {
    ...view,
    clearDraft,
    update: (activityLog: PiRpcActivityEntry[]) =>
      view.rerender(<Controlled activityLog={activityLog} />),
  };
}

let triggerResizeObservers: () => Promise<void>;

function setScrollMetrics(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
}

function expectTrailingRouteIndicator(indicator: HTMLElement) {
  const summary = indicator.closest("summary");
  expect(summary).not.toBeNull();
  expect(summary).toHaveClass("pi-tool-summary-has-route");
  expect(indicator).toHaveClass("pi-tool-route-slot");
  const summaryChildren = Array.from(summary!.children);
  expect(summaryChildren[summaryChildren.length - 1]).toBe(indicator);
}

beforeEach(() => {
  triggerResizeObservers = installResizeObserverMock().triggerResize;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ActivityFeed", () => {
  it.each([1, 2])("renders a mixed input count once beside unchanged text (%i)", (imageCount) => {
    const { container } = renderFeed([
      { type: "user-input", text: "Original prompt", imageCount, ts: 1 },
    ]);
    expect(screen.getByText("Original prompt")).toBeInTheDocument();
    const marker = screen.getByText(
      `${imageCount} ${imageCount === 1 ? "image" : "images"} attached`,
    );
    expect(marker.closest(".pi-entry-user")).toHaveTextContent("Original prompt");
    expect(container.querySelectorAll(".pi-entry-image-count")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Copy prompt" })).toBeNull();
  });

  it.each([undefined, 0, -1, 1.5, NaN, Infinity])(
    "does not fabricate a count for absent/invalid metadata (%s)",
    (imageCount) => {
      const { container } = renderFeed([
        { type: "user-input", text: "Legacy text", imageCount, ts: 1 },
      ]);
      expect(screen.getByText("Legacy text")).toBeInTheDocument();
      expect(container.querySelector(".pi-entry-image-count")).toBeNull();
    },
  );

  it.each(["1 image attached", "2 images attached"])(
    "preserves literal/image-only text without duplicate metadata: %s",
    (text) => {
      const { container } = renderFeed([{ type: "user-input", text, ts: 1 }]);
      expect(screen.getAllByText(text)).toHaveLength(1);
      expect(container.querySelector(".pi-entry-image-count")).toBeNull();
    },
  );
  it.each(["> **Quote**\n> - item", piMarkdownTables])(
    "switches Session text from literal to Markdown only when complete",
    (text) => {
      const completed = renderFeed([{ type: "text", delta: text, ts: 1 }]);
      expect(completed.container.querySelector("blockquote, table")).not.toBeNull();
      completed.unmount();
      const running = renderFeed([{ type: "text", delta: text, ts: 1 }], true);
      expect(running.container.querySelector("blockquote, table")).toBeNull();
      expect(running.container.querySelector("pre")?.textContent).toBe(text);
    },
  );

  it("passes the feed's resolver and only known safe links to the Session callback", () => {
    const open = vi.fn();
    const resolver = createPiMarkdownFileReferenceResolver(["/workspace/task/checklist.md"]);
    const delta =
      "Files: checklist.md and unknown.md. [safe](https://example.com) [unsafe](javascript:alert(1)) https://github.com/o/r/pull/64.";
    const { getByText } = renderFeed(
      [{ type: "text", delta, ts: 1 }],
      false,
      open,
      undefined,
      undefined,
      resolver,
    );
    const pr = "https://github.com/o/r/pull/64";
    for (const name of ["checklist.md", "safe", pr])
      fireEvent.click(screen.getByRole("button", { name }));
    expect(open.mock.calls).toEqual([
      ["/workspace/task/checklist.md"],
      ["https://example.com"],
      [pr],
    ]);
    expect(screen.queryByRole("button", { name: /unknown.md|unsafe/ })).toBeNull();
    expect(getByText("unsafe").tagName).toBe("SPAN");
  });

  it("shows route state without elapsed timers across live and completed tools", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const tools: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "stream",
        name: "bash",
        partialArgs: '{"command":"sleep 10"}',
        ts: 1,
        startedAt: 9_000,
      },
      ...["bash", "read", "edit", "write", "custom-tool"].map((name, i) => ({
        type: "tool-use" as const,
        id: `run-${name}`,
        name,
        input: { path: "/tmp/x", command: "sleep" },
        ts: 2 + i,
        startedAt: i === 4 ? 10_000 - 627_000 : 5_000,
      })),
      {
        type: "tool-output-streaming",
        toolUseId: "live",
        toolName: "bash",
        content: "working output",
        ts: 8,
        startedAt: 100,
      },
      { type: "tool-use", id: "ok", name: "bash", input: { command: "echo ok" }, ts: 9 },
      {
        type: "tool-result",
        toolUseId: "ok",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 10,
      },
      {
        type: "tool-use",
        id: "bad",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "missing", newText: "replacement" },
        ts: 11,
      },
      {
        type: "tool-result",
        toolUseId: "bad",
        toolName: "edit",
        filePath: "src/App.tsx",
        content: "oldText not found",
        isError: true,
        ts: 12,
      },
    ];
    const view = renderFeed(tools, true);
    for (const [label, text, count] of [
      ["streaming arguments", "streaming", 2],
      ["executing", "running", 5],
      ["completed successfully", "done", 1],
      ["completed with error", "error", 1],
    ] as const) {
      const indicators = screen.getAllByLabelText(`Tool route: ${label}`);
      expect(indicators).toHaveLength(count);
      for (const indicator of indicators) {
        if (label !== "streaming arguments") expectTrailingRouteIndicator(indicator);
        expect(indicator).toHaveTextContent(text);
      }
    }
    expectTrailingRouteIndicator(screen.getAllByLabelText("Tool route: streaming arguments")[0]);
    expect(screen.getByText("working output")).toBeVisible();
    act(() => vi.advanceTimersByTime(627_000));
    expect(screen.getAllByLabelText("Tool route: executing")).toHaveLength(5);
    expect(screen.queryByLabelText("Tool route: missing terminal result")).toBeNull();
    expect(
      screen.getByLabelText("Tool route: completed with error").closest("summary"),
    ).not.toHaveTextContent("editing…");
    expect(view.container).not.toHaveTextContent("⏱");
    expect(view.container.querySelectorAll(".pi-entry-status")).toHaveLength(0);
    view.unmount();
    expect(renderFeed(tools, true).container).not.toHaveTextContent("⏱");
  });

  it.each([
    "Context compacted",
    "Context auto-compacted; continuing…",
    "Compaction cancelled",
    "Auto-compaction cancelled; continuing…",
    "Compaction failed: provider unavailable",
    "Auto-compaction failed: no model",
    "Compaction ended; result unavailable",
  ])("renders meaningful compaction outcome without start chatter: %s", (status) => {
    const view = renderFeed([
      { type: "status", status: "Compacting context...", ts: 1 },
      { type: "status", status, ts: 2 },
      { type: "compact", id: "old-outcome", originalType: "status", title: status, ts: 3 },
    ]);
    expect(view.container.textContent).not.toContain("Compacting context...");
    expect(screen.getAllByText(status)).toHaveLength(2);
  });

  it("classifies routine and actionable status activity conservatively", () => {
    const statuses = [
      "",
      "Pi run started",
      "Turn ended; awaiting Pi settlement",
      "Pi low-level run ended; awaiting settlement",
      "Queue updated: 1 steering, 0 follow-up",
      "Pi is still active",
      "Pi is still active · 2 pending",
      "Compaction complete; awaiting Pi settlement",
      "Attempt 1/3 · delay 500ms",
      "error: connection lost",
      "Operation aborted",
      "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
      "Provider returned a new diagnostic status",
    ];
    const log: PiRpcActivityEntry[] = statuses.map((status, index) => ({
      type: "status" as const,
      status,
      ts: index,
    }));

    expect([...buildActivityFeedRenderPlan(log).hiddenStatusIndexes]).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 11,
    ]);
  });

  it.each(["Pi is compacting", "  pI IS cOmPaCtInG\n"])(
    "hides only status rows for %j and routine activity in planning and rendering",
    (status) => {
      const routine = [
        "Pi is still active · 12 pending",
        "Pi low-level run ended; awaiting settlement",
        "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
        "Pi run started",
      ];
      const visible = [
        "Pi is compacting: failed",
        "Compaction failed; manual recovery required",
        "Provider returned a new diagnostic status",
        "Operation aborted",
        "Pi RPC did not answer quiet-session reconciliation; use manual recovery.",
      ];
      const statusRow = (text: string, ts: number) => ({
        type: "status" as const,
        status: text,
        ts,
      });
      const log: PiRpcActivityEntry[] = [
        statusRow(status, 1),
        {
          type: "compact",
          id: "detail",
          title: "Status",
          detail: status,
          originalType: "status",
          ts: 2,
        },
        { type: "compact", id: "fallback", title: status, originalType: "status", ts: 3 },
        { type: "text", delta: status, ts: 4 },
        { type: "user-input", text: status, ts: 5 },
        { type: "tool-use", id: "tool", name: "bash", input: { command: "echo ok" }, ts: 6 },
        statusRow(visible[0], 7),
        statusRow(routine[0], 8),
        {
          type: "tool-result",
          toolUseId: "tool",
          toolName: "bash",
          content: status,
          isError: false,
          ts: 9,
        },
        { type: "compact", id: "text", title: status, originalType: "text", ts: 10 },
        {
          type: "compact",
          id: "old-status",
          title: "Status",
          detail: routine[1],
          originalType: "status",
          ts: 11,
        },
        ...routine.slice(2).map((text, i) => statusRow(text, 12 + i)),
        ...visible.slice(1).map((text, i) => statusRow(text, 14 + i)),
      ];
      const original = structuredClone(log);
      const plan = buildActivityFeedRenderPlan(log);
      expect([...plan.hiddenStatusIndexes]).toEqual([0, 1, 2, 7, 10, 11, 12]);
      expect(plan.pairedResultIndexByToolUseIndex.get(5)).toBe(8);
      expect(plan.latestUserInputIdx).toBe(4);
      expect(log).toEqual(original);
      const { container } = renderFeed(log);
      for (const selector of [".pi-entry-user", ".pi-entry-assistant", ".pi-bash-result"])
        expect(container.querySelector(selector)).toHaveTextContent(status.trim());
      expect(container.querySelectorAll(".pi-entry-compact")).toHaveLength(1);
      expect(container.querySelectorAll("details.pi-tool-entry")).toHaveLength(1);
      for (const text of routine) expect(container).not.toHaveTextContent(text);
      for (const text of [...visible, "echo ok"]) expect(container).toHaveTextContent(text);
    },
  );

  it("precomputes large-log tool pairing, streaming suppression, and hidden status rows in one render plan", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-call-streaming", id: "tool-1", name: "bash", partialArgs: "{", ts: 0 },
    ];
    for (let i = 1; i <= 1_000; i += 1) {
      log.push({
        type: "tool-use",
        id: `tool-${i}`,
        name: "bash",
        input: { command: `echo ${i}` },
        ts: i * 2,
      });
      log.push({
        type: "tool-result",
        toolUseId: `tool-${i}`,
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: i * 2 + 1,
      });
    }

    const plan = buildActivityFeedRenderPlan(log);

    expect(plan.pairedResultIndexByToolUseIndex.size).toBe(1_000);
    expect(plan.pairedResultIndexes.size).toBe(1_000);
    expect(plan.pairedResultIndexByToolUseIndex.get(1)).toBe(2);
    expect(plan.pairedResultIndexByToolUseIndex.get(1_999)).toBe(2_000);
    expect(plan.hiddenStreamingToolIndexes.has(0)).toBe(true);
  });

  it.each([0, 40])("keeps an initial prompt summary bounded with %i later entries", (later) => {
    const prompt =
      "# Task prompt\n\nUse **verbatim** [a link](https://example.com).\n\n```\nconst x = 1;\n```";
    const log: PiRpcActivityEntry[] = [
      {
        type: "initial-prompt",
        text: prompt,
        source: "kanban-dispatcher",
        runId: "workflow-1",
        taskPath: "/ws/task",
        ts: 1,
      },
    ];
    appendLaterCompactEntries(log, later);
    const { container, getByText } = renderFeed(log);
    const entry = container.querySelector<HTMLDetailsElement>(".pi-entry-initial-prompt")!;
    const summary = entry.querySelector("summary")!;
    expect(summary).toHaveTextContent(
      `Initial prompt${prompt.split("\n").length} lines · ${prompt.length} chars`,
    );
    expect(summary).not.toHaveTextContent("verbatim");
    expect(entry.open).toBe(later === 0);
    expect(container.querySelector(".pi-initial-prompt-body .pi-entry-markdown") !== null).toBe(
      later === 0,
    );
    if (later) fireEvent.click(summary);
    expect(container.querySelector(".pi-initial-prompt-body > .pi-entry-markdown")).not.toBeNull();
    expect(container.querySelector(".pi-initial-prompt-body > .pi-entry-pre")).toBeNull();
    expect(getByText("Task prompt").tagName).toBe("H3");
    expect(getByText("a link")).toHaveClass("pi-markdown-link-button");
    expect(container.querySelector(".pi-entry-markdown-code")).toHaveTextContent("const x = 1;");
    expect(container).toHaveTextContent("Kanban dispatcher prompt sent to Pi RPC · workflow-1");
    expect(screen.queryByRole("button", { name: "Copy prompt" })).toBeNull();
  });

  it("opens recent completed replies as Markdown and collapses only backlog beyond 40", () => {
    const log: PiRpcActivityEntry[] = [{ type: "user-input", text: "first", ts: 0 }];
    appendLaterCompactEntries(log, 65, 0);
    log.push(
      { type: "user-input", text: "second", ts: 66 },
      { type: "text", delta: "latest reply", ts: 67 },
    );
    const { container } = renderFeed(log);
    const open = [...container.querySelectorAll("details.pi-entry-collapsible")].map((entry) =>
      entry.hasAttribute("open"),
    );
    expect(open).toHaveLength(66);
    expect(open.slice(0, 26).every((value) => !value)).toBe(true);
    expect(open.slice(26).every(Boolean)).toBe(true);
    expect([...container.querySelectorAll(".pi-entry-markdown")].at(-1)).toHaveTextContent(
      "latest reply",
    );
  });

  it("keeps current-turn text/thinking in pre mode while a turn is running", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "first", ts: 1 },
      { type: "text", delta: "old reply", ts: 2 },
      { type: "user-input", text: "second", ts: 3 },
      { type: "text", delta: "streaming text", ts: 4 },
      { type: "thinking", delta: "streaming thinking", ts: 5 },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(1);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(2);
  });

  it.each([0, 3, 40])("keeps a native fallback accessible after %i later entries", (later) => {
    const log = questionEntries("native");
    appendLaterCompactEntries(log, later);
    const { container, getByRole, queryByText } = renderFeed(log);
    const details = container.querySelector<HTMLDetailsElement>("details.pi-tool-questionnaire")!;
    const label = details.querySelector("summary")!;
    expect(label).toHaveTextContent(/Questionnaire.*1 question/);
    expect(details.open).toBe(later < 40);
    if (!details.open) {
      expect(queryByText(scopeQuestion.prompt)).toBeNull();
      fireEvent.click(label);
    }
    expect(getByRole("radio", { name: /Answer A/ })).toBeVisible();
    expect(getByRole("button", { name: "Send answers to Pi" })).toBeVisible();
    expect(details).not.toHaveTextContent(
      /needs answers|Pivan fallback UI is active|Native tool error|Cannot read properties of undefined/,
    );
    expect(details.querySelector(".pi-questionnaire-header")).toBeNull();
  });

  it.each([0, 40])("submits standalone protocol answers after %i later entries", (later) => {
    const send = vi.fn();
    const log = questionEntries("protocol");
    appendLaterCompactEntries(log, later);
    const { container, getByRole, queryByText } = renderFeed(log, false, undefined, send);
    const details = container.querySelector<HTMLDetailsElement>("details.pi-tool-questionnaire")!;
    const label = details.querySelector("summary")!;
    expect(label).toHaveTextContent(/Questionnaire.*1 question/);
    expect(details.open).toBe(later === 0);
    if (!details.open) {
      expect(queryByText(scopeQuestion.prompt)).toBeNull();
      fireEvent.click(label);
    }
    expect(container).not.toHaveTextContent(/pivan-questionnaire|Hidden protocol title/);
    fireEvent.click(getByRole("radio", { name: /Answer A/ }));
    fireEvent.click(getByRole("button", { name: "Send answers to Pi" }));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]",
    );
  });

  it.each([
    ["protocol", "manual"],
    ["protocol", "stale"],
    ["native", "manual"],
    ["native", "stale"],
    ["legacy", "manual"],
    ["legacy", "stale"],
  ] as const)("retains separate %s drafts until %s collapse", (source, collapse) => {
    const log = questionEntries(source);
    const view = renderDraftFeed(log);
    const comments = () => screen.getAllByLabelText(commentsLabel);
    comments().forEach((input, i) => {
      expect(input).toHaveValue("");
      fireEvent.change(input, { target: { value: `Instance ${i} context\non two lines` } });
    });
    if (source === "protocol") {
      fireEvent.click(screen.getByLabelText("Other"));
      fireEvent.change(screen.getByLabelText(answerLabel), { target: { value: "Custom answer" } });
    }
    view.update(log);
    comments().forEach((input, i) =>
      expect(input).toHaveValue(`Instance ${i} context\non two lines`),
    );
    if (source === "protocol")
      expect(screen.getByLabelText(answerLabel)).toHaveValue("Custom answer");
    const outer = view.container.querySelector<HTMLDetailsElement>(
      source === "legacy" ? "details.pi-entry-assistant" : "details.pi-tool-questionnaire",
    )!;
    if (collapse === "manual") {
      outer.open = false;
      fireEvent(outer, new Event("toggle", { bubbles: true }));
    } else {
      const backlog = [...log];
      appendLaterCompactEntries(backlog, 40);
      view.update(backlog);
    }
    expect(outer.open).toBe(false);
    if (source === "protocol") expect(view.clearDraft).toHaveBeenCalledWith("protocol:0:1:part:0");
    fireEvent.click(outer.querySelector("summary")!);
    for (const widget of view.container.querySelectorAll<HTMLDetailsElement>(
      "details.pi-tool-questionnaire",
    )) {
      if (!widget.open) fireEvent.click(widget.querySelector("summary")!);
    }
    expect(comments()).toHaveLength(source === "legacy" ? 2 : 1);
    for (const input of comments()) expect(input).toHaveValue("");
    if (source === "protocol") expect(screen.getByLabelText(answerLabel)).toHaveValue("");
  });

  it.each([false, true])(
    "binds confirmation without hiding neighboring Markdown (mixed: %s)",
    (mixed) => {
      const send = vi.fn();
      const confirmMessage = "Confirmation: create the task ticket as drafted.";
      const prompt = "Create the task ticket as drafted?";
      const block = standaloneQuestionnaire({
        style: "confirmation",
        confirmLabel: "Confirm",
        confirmMessage,
        questions: [
          {
            id: "final_confirmation",
            prompt,
            label: "Create task?",
            options: [{ value: "confirm", label: "Confirm" }],
            allowOther: true,
          },
        ],
      });
      const delta = mixed
        ? `## Final draft summary\n\n- **Goal:** Keep the draft visible.\n\n${block}\n\nAfter confirmation, create the canonical task files.`
        : block;
      const { container, getByRole } = renderFeed(
        [{ type: "text", delta, ts: 1 }],
        false,
        undefined,
        send,
      );
      expect(container.querySelector("details.pi-tool-questionnaire summary")).toHaveTextContent(
        /Confirmation.*confirm or comment/,
      );
      expect(container).toHaveTextContent(prompt);
      expect(container).toHaveTextContent("Comment does not confirm.");
      expect(container).not.toHaveTextContent(/pivan-questionnaire|Hidden protocol title/);
      if (mixed) {
        expect(getByRole("heading", { name: "Final draft summary" })).toBeVisible();
        expect(container).toHaveTextContent("Keep the draft visible.");
        expect(container).toHaveTextContent("After confirmation, create the canonical task files.");
      }
      fireEvent.click(getByRole("button", { name: "Confirm" }));
      expect(send).toHaveBeenCalledExactlyOnceWith(confirmMessage);
    },
  );

  it.each([
    ["src/App.tsx", "", "1 line · 17 chars"],
    ["/ws/epics/E0007/plan.md", "# plan\nlarge content", "2 lines · 20 chars"],
  ])("renders a completed read of %s as a static file reference", (path, content, meta) => {
    const { container, getByRole, getAllByText } = renderFeed([
      { type: "tool-use", id: "read", name: "read", input: { path }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "read",
        toolName: "read",
        content,
        isError: false,
        resultMeta: meta,
        ts: 2,
      },
    ]);
    const row = container.querySelector(".pi-tool-read.pi-read-row")!;
    expect(row).toHaveTextContent("Read");
    expect(getAllByText(path)).toHaveLength(1);
    expect(getAllByText(meta)).toHaveLength(1);
    expect(getByRole("button", { name: "Open read file" })).toBeVisible();
    expect(
      container.querySelector(
        "details, summary, [aria-expanded], .pi-entry-body, [data-testid='pi-code-preview']",
      ),
    ).toBeNull();
    fireEvent.click(row);
    expect(container).not.toHaveTextContent("large content");
  });

  it.each(["pending edit", "standalone result"])(
    "loads a collapsed %s diff only when opened",
    (kind) => {
      const pending = kind === "pending edit";
      const hunk = {
        path: "src/App.tsx",
        beforeStartLine: 1,
        beforeEndLine: 1,
        afterStartLine: 1,
        afterEndLine: 1,
        oldText: "old",
        newText: "new",
      };
      const entry: PiRpcActivityEntry = pending
        ? {
            type: "tool-use",
            id: "edit-pending",
            name: "edit",
            input: { path: "src/App.tsx", oldText: "old", newText: "new" },
            ts: 1,
          }
        : {
            type: "tool-result",
            toolUseId: "standalone",
            toolName: "edit",
            filePath: "src/App.tsx",
            content: "ok",
            isError: false,
            diffPayload: {
              before: "old",
              after: "new",
              source: "pi-rpc-tool-result-diff",
              hunks: [hunk],
            },
            ts: 1,
          };
      const { container, getByTestId, queryByTestId } = renderFeed([entry], pending);
      expect(container).toHaveTextContent(pending ? "editing…" : "Tool result");
      expect(container).toHaveTextContent("src/App.tsx");
      expect(container.querySelector("details")).not.toHaveAttribute("open");
      expect(queryByTestId("pi-static-diff")).toBeNull();
      fireEvent.click(container.querySelector("summary.pi-tool-summary")!);
      expect(getByTestId("pi-static-diff")).toHaveAttribute("data-language", "typescript");
      expect(getByTestId("pi-static-diff")).toHaveTextContent(/old.*new/);
    },
  );

  const fullFile = (line: string) =>
    Array.from({ length: 120 }, (_, i) => (i === 59 ? line : `line ${i + 1}`)).join("\n");
  const fullFileHunk = {
    path: "example.ts",
    beforeStartLine: 60,
    beforeEndLine: 60,
    afterStartLine: 60,
    afterEndLine: 60,
    oldText: "old",
    newText: "new",
    matchStatus: "exact" as const,
  };
  it.each([
    [
      "new write",
      "write",
      { path: "src/new.ts", content: "const x = 1;" },
      "",
      "const x = 1;",
      "pi-code-preview",
      [],
    ],
    [
      "full-file edit",
      "edit",
      { path: "example.ts", oldText: "old", newText: "new" },
      fullFile("old"),
      fullFile("new"),
      "pi-static-diff",
      [fullFileHunk],
    ],
    [
      "existing write",
      "write",
      { path: "example.ts", content: "const value = 9;" },
      "const value = 8;",
      "const value = 9;",
      "pi-static-diff",
      [],
    ],
  ])(
    "opens a recent %s result with the right preview and inspection route",
    (_label, name, input, before, after, preview, hunks) => {
      const inspect = vi.fn();
      const log: PiRpcActivityEntry[] = [
        { type: "tool-use", id: "file", name, input, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "file",
          content: "ok",
          isError: false,
          ts: 2,
          diffPayload: { before, after, source: "pi-rpc", toolName: name, hunks },
        },
      ];
      const view = renderWithProviders(
        <ActivityFeed activityLog={log} isRunning={false} onInspectTool={inspect} />,
      );
      expect(view.container.querySelector("details.pi-tool-entry")).toHaveAttribute("open");
      const shown = view.getByTestId(preview);
      for (const text of hunks.length
        ? ["@@ -60 +60 @@", "old", "new"]
        : [after, before].filter(Boolean))
        expect(shown).toHaveTextContent(text);
      if (preview === "pi-static-diff")
        expect(shown).toHaveAttribute("data-language", "typescript");
      expect(
        view.queryByTestId(preview === "pi-code-preview" ? "pi-static-diff" : "pi-code-preview"),
      ).toBeNull();
      fireEvent.click(
        view.getByRole("button", {
          name: "Tool route: completed successfully. Inspect tool call in AI Trace",
        }),
      );
      expect(inspect).toHaveBeenCalledExactlyOnceWith("file");
    },
  );

  it.each(["edit", "write"])(
    "opens paired %s fallback previews without inventing diff history",
    (name) => {
      const input =
        name === "edit"
          ? { path: "example.ts", edits: [{ oldText: "old fallback", newText: "new fallback" }] }
          : { path: "example.ts", content: "new fallback" };
      const view = renderFeed([
        { type: "tool-use", id: "fallback", name, input, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "fallback",
          content: "file operation failed",
          isError: true,
          ts: 2,
        },
      ]);
      const row = view.container.querySelector("details.pi-tool-entry");
      expect(row).toHaveAttribute("open");
      expect(row).toHaveClass("pi-tool-error");
      expect(
        view.getByTestId(name === "edit" ? "pi-static-diff" : "pi-code-preview"),
      ).toHaveTextContent("new fallback");
      expect(view.getByLabelText("Tool route: completed with error")).toHaveTextContent("error");
    },
  );

  it.each([false, true])(
    "shows completed bash command summaries (streamed first: %s)",
    (streamed) => {
      const command = streamed ? "npm test -- --runInBand" : "npm test";
      const use = (
        id: string,
        name: string,
        input: Record<string, unknown>,
        ts: number,
      ): PiRpcActivityEntry[] => [
        { type: "tool-use", id, name, input, ts },
        {
          type: "tool-result",
          toolUseId: id,
          toolName: name,
          content: id === "bash" ? "ok\ndone" : "file",
          isError: false,
          ts: ts + 1,
        },
      ];
      const log: PiRpcActivityEntry[] = streamed
        ? [
            {
              type: "tool-call-streaming",
              id: "bash",
              name: "bash",
              partialArgs: JSON.stringify({ command }),
              ts: 0,
            },
            ...use("bash", "bash", { command }, 1),
          ]
        : [
            ...use("bash", "bash", { command }, 1),
            ...use("read", "read", { path: "example.ts" }, 3),
          ];
      const { container } = renderFeed(log);
      const tool = container.querySelector<HTMLDetailsElement>(
        "details.pi-tool-entry.pi-tool-bash",
      )!;
      expect(tool.querySelector("summary")).toHaveTextContent(`Bash${command}2 lines · 7 chars`);
      expect(container).not.toHaveTextContent("streaming…");
      expect(tool.open).toBe(streamed);
      if (!streamed) {
        expect(container.querySelector(".pi-bash-command")).toBeNull();
        fireEvent.click(tool.querySelector("summary")!);
      }
      expect(container.querySelector(".pi-bash-command")).toHaveTextContent(`$ ${command}`);
      expect(container.textContent).toContain("ok\ndone");
    },
  );

  it.each([
    ["bash", '{"command":"npm test', "$ npm test", ".pi-bash-command"],
    [
      "write",
      '{"path":"src/new.ts","content":"const x = 1;',
      "const x = 1;",
      "[data-testid='pi-code-preview']",
    ],
    [
      "edit",
      '{"path":"src/App.tsx","oldText":"old","newText":"new',
      "-old1+new",
      "[data-testid='pi-static-diff']",
    ],
  ])(
    "previews streaming %s arguments in its specialized card",
    (name, partialArgs, preview, selector) => {
      const { container } = renderFeed(
        [{ type: "tool-call-streaming", id: "s1", name, partialArgs, ts: 1 }],
        true,
      );
      expect(container.querySelector(`.pi-tool-${name}`)).not.toBeNull();
      expect(container.querySelector(selector)?.textContent?.replace(/\s+/g, "")).toContain(
        preview.replace(/\s+/g, ""),
      );
      if (name === "bash") expect(container).toHaveTextContent("streaming…");
      else
        expect(container).toHaveTextContent(name === "write" ? "src/new.ts" : "src/App.tsx1 edit");
    },
  );

  it.each([
    ["pinned", 780],
    ["scrolled back", 120],
  ])("keeps a growing write preview %s", async (mode, expected) => {
    const write = (content: string, ts: number): PiRpcActivityEntry[] => [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: JSON.stringify({ content }),
        ts,
      },
    ];
    const { rerender, getByTestId } = renderFeed(write("line 1\n", 1), true);
    const preview = getByTestId("pi-code-preview") as HTMLDivElement;
    setScrollMetrics(preview, 400, 120);
    await act(async () => {
      await flushAnimationFrames();
    });
    for (const top of mode === "pinned" ? [280] : [280, 120]) {
      preview.scrollTop = top;
      fireEvent.scroll(preview);
    }
    setScrollMetrics(preview, 900, 120);
    rerender(
      <ActivityFeed
        activityLog={write(Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n"), 2)}
        isRunning
      />,
    );
    await triggerResizeObservers();
    expect(preview.scrollTop).toBe(expected);
  });

  it("renders completed thinking literally safe while streaming thinking stays raw", () => {
    const { container, getByText } = renderFeed(
      [
        { type: "user-input", text: "second", ts: 3 },
        { type: "thinking", delta: "<!-- —>\n**done thinking**", ts: 5, complete: true },
        { type: "thinking", delta: "streaming thinking", ts: 6 },
      ],
      true,
    );
    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(1);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(1);
    expect(getByText("done thinking").tagName).toBe("STRONG");
    expect(container).toHaveTextContent("<!-- —>");
  });

  it("expands only the latest completed thinking slot", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 5 }, (_, i) => ({
      type: "thinking" as const,
      delta: `thinking ${i + 1}`,
      ts: i + 1,
      complete: true,
    }));

    const { container } = renderFeed(log, false);
    const thinkingEntries = [...container.querySelectorAll("details.pi-entry-thinking")];
    expect(thinkingEntries.map((entry) => entry.hasAttribute("open"))).toEqual(
      [1, 2, 3, 4, 5].map((n) => n === 5),
    );
    expect(container.textContent).not.toContain("thinking 1");
    fireEvent.click(thinkingEntries[0].querySelector("summary")!);
    expect(container.textContent).toContain("thinking 1");
    expect(container.textContent).toContain("thinking 5");
  });

  it("styles loose Markdown lists without raw-code fallback", () => {
    const { container } = renderFeed([
      {
        type: "text",
        ts: 1,
        delta: "- **Advanced memory**\n\n  - Open memory file\n  - Reveal in Finder",
      },
    ]);
    const body = container.querySelector(".pi-entry-markdown")!;
    expect(body.querySelectorAll("li")).toHaveLength(3);
    expect(body.querySelector("pre")).toBeNull();
    expect(appCssSource).toMatch(/\.pi-entry-markdown\s*\{[^}]*white-space:\s*normal;/);
    expect(appCssSource).toMatch(
      /\.pi-entry-markdown li > p:first-child\s*\{[^}]*display:\s*inline;/,
    );
  });

  it.each(["recent ref", "old ref", "old text", "old initial-prompt", "old user-input"])(
    "opens a compact %s row only on demand",
    (kind) => {
      const hydrate = vi.fn();
      const [age, type] = kind.split(" ");
      const ref =
        type === "ref"
          ? { hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 1, messageId: "m1" } }
          : {};
      const log: PiRpcActivityEntry[] = [
        {
          type: "compact",
          id: "compact",
          title: "Assistant",
          detail: "short preview",
          originalType: type === "ref" ? "text" : type,
          ts: 1,
          ...ref,
        },
      ];
      if (age === "old") {
        log.push({ type: "user-input", text: "next turn", ts: 2 });
        appendLaterCompactEntries(log, 45);
      }
      const { getByText } = renderFeed(
        log,
        false,
        undefined,
        undefined,
        hydrate,
        undefined,
        undefined,
        () => true,
      );
      const details = getByText("Assistant").closest("details") as HTMLDetailsElement;
      expect(details.open).toBe(age === "recent");
      if (age === "old") {
        expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
        expect(getByText("short preview")).toBeVisible();
        details.open = true;
        fireEvent(details, new Event("toggle"));
      }
      if (type === "ref") fireEvent.click(within(details).getByText("Expand original"));
      expect(hydrate).toHaveBeenCalledWith("compact");
      expect(details.querySelector(".pi-compact-hydration-body")).not.toBeNull();
      expect(screen.queryByText("Original content unavailable.")).toBeNull();
      details.open = false;
      fireEvent(details, new Event("toggle"));
      expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
    },
  );

  it("shows a loaded original and releases it when the mounted transcript becomes hidden", () => {
    const release = vi.fn();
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
    const feed = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <ActivityFeed activityLog={log} isRunning={false} onReleaseCompactEntry={release} />
      </Activity>
    );
    const { rerender } = renderWithProviders(feed("visible"), { store: createTestStore() });
    const details = screen.getByText("Retained thinking").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Original entry")).toBeVisible();
    expect(screen.getByText("full thinking")).toBeVisible();
    release.mockClear();
    rerender(feed("hidden"));
    expect(details).not.toBeVisible();
    expect(release).toHaveBeenCalledExactlyOnceWith("thinking:retained");
  });
});
