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
  it("renders completed quotations in Session but preserves streaming source", () => {
    const text = "> **Quote**\n> - item";
    const completed = renderFeed([{ type: "text", delta: text, ts: 1 }]);
    expect(completed.container.querySelector("blockquote li")).toHaveTextContent("item");
    completed.unmount();
    const running = renderFeed([{ type: "text", delta: text, ts: 1 }], true);
    expect(running.container.querySelector("blockquote")).toBeNull();
    expect(running.container.querySelector("pre")?.textContent).toBe(text);
  });
  it("renders completed table messages through the real Session body but leaves running text literal", () => {
    const completed = renderFeed([{ type: "text", delta: piMarkdownTables, ts: 1 }]);
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "16.1 GiB" })).toHaveStyle({ textAlign: "right" });
    completed.unmount();
    const running = renderFeed([{ type: "text", delta: piMarkdownTables, ts: 1 }], true);
    expect(screen.queryByRole("table")).toBeNull();
    expect(running.container.querySelector("pre")?.textContent).toBe(piMarkdownTables);
  });
  it("keeps unknown file-reference samples inert in the Session feed", () => {
    const onOpenMarkdownLink = vi.fn();
    renderFeed(
      [{ type: "text", delta: "Files: checklist.md and src/components/pi/PiMarkdown.tsx", ts: 1 }],
      false,
      onOpenMarkdownLink,
    );

    expect(screen.queryByRole("button", { name: "checklist.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "src/components/pi/PiMarkdown.tsx" })).toBeNull();
    expect(onOpenMarkdownLink).not.toHaveBeenCalled();
  });

  it("opens known task artifacts through the Session link boundary", () => {
    const onOpenMarkdownLink = vi.fn();
    renderFeed(
      [{ type: "text", delta: "Files: checklist.md and unknown.md", ts: 1 }],
      false,
      onOpenMarkdownLink,
      undefined,
      undefined,
      createPiMarkdownFileReferenceResolver(["/workspace/task/checklist.md"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "checklist.md" }));

    expect(onOpenMarkdownLink).toHaveBeenCalledWith("/workspace/task/checklist.md");
    expect(screen.queryByRole("button", { name: "unknown.md" })).toBeNull();
  });

  it("renders a compact streaming route indicator for live tool-call rows", () => {
    const entry: PiRpcActivityEntry = {
      type: "tool-call-streaming",
      id: "tool-1",
      name: "bash",
      partialArgs: '{"command":"sleep 10"}',
      ts: 1,
      startedAt: 1,
    };

    const view = renderFeed([entry], true);

    expectTrailingRouteIndicator(screen.getByLabelText("Tool route: streaming arguments"));
    expect(screen.getByLabelText("Tool route: streaming arguments")).toHaveTextContent("streaming");
    expect(view.container.querySelectorAll(".pi-entry-status")).toHaveLength(0);
  });

  it("keeps pending edit/write routes running beyond 627 seconds without missing-result claims", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const runningEdit: PiRpcActivityEntry = {
      type: "tool-use",
      id: "tool-edit",
      name: "edit",
      input: { path: "src/App.tsx", oldText: "old", newText: "new" },
      ts: 8_000,
      startedAt: 8_000,
    };
    const staleWrite: PiRpcActivityEntry = {
      type: "tool-use",
      id: "tool-write",
      name: "write",
      input: { path: "notes.md", content: "hello" },
      ts: 1_000,
      startedAt: 10_000 - 627_000,
    };

    renderFeed([runningEdit, staleWrite], true);

    for (const indicator of screen.getAllByLabelText("Tool route: executing")) {
      expectTrailingRouteIndicator(indicator);
      expect(indicator).toHaveTextContent("running");
    }
    act(() => vi.advanceTimersByTime(627_000));
    expect(screen.queryByLabelText("Tool route: missing terminal result")).toBeNull();
    expect(screen.getAllByLabelText("Tool route: executing")).toHaveLength(2);
  });

  it("renders success and error route indicators on paired tool rows", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "tool-ok",
        name: "bash",
        input: { command: "echo ok" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "tool-ok",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 2,
        resultMeta: "1 line",
      },
      {
        type: "tool-use",
        id: "tool-error",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "missing", newText: "replacement" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "tool-error",
        toolName: "edit",
        filePath: "src/App.tsx",
        content: "oldText not found",
        isError: true,
        ts: 4,
      },
    ];

    renderFeed(log, false);

    const doneIndicator = screen.getByLabelText("Tool route: completed successfully");
    const errorIndicator = screen.getByLabelText("Tool route: completed with error");
    expectTrailingRouteIndicator(doneIndicator);
    expectTrailingRouteIndicator(errorIndicator);
    expect(doneIndicator).toHaveTextContent("done");
    expect(errorIndicator).toHaveTextContent("error");
    expect(screen.queryByText("editing…")).toBeNull();
  });

  it("never shows a preparation timer even after long argument streaming", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const entry: PiRpcActivityEntry = {
      type: "tool-call-streaming",
      id: "tool-1",
      name: "bash",
      partialArgs: '{"command":"sleep 10"}',
      ts: 9_000,
      startedAt: 9_000,
    };

    const view = renderFeed([entry], true);
    expect(view.container.textContent).not.toContain("⏱");

    act(() => vi.advanceTimersByTime(627_000));
    expect(view.container.textContent).not.toContain("⏱");
  });

  it("does not restore a live feed timer on remount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const entry: PiRpcActivityEntry = {
      type: "tool-use",
      id: "tool-1",
      name: "bash",
      input: { command: "sleep 20" },
      ts: 5_000,
      startedAt: 5_000,
    };

    const firstView = renderFeed([entry], true);
    expect(firstView.container.textContent).not.toContain("⏱");
    firstView.unmount();

    vi.setSystemTime(15_000);
    const returnedView = renderFeed([entry], true);
    expect(returnedView.container.textContent).not.toContain("⏱");
  });

  it.each(["bash", "read", "edit", "write", "custom-tool"])(
    "omits live elapsed timing from %s tool cards",
    (name) => {
      vi.useFakeTimers();
      vi.setSystemTime(10_000);
      const entry: PiRpcActivityEntry = {
        type: "tool-use",
        id: `tool-${name}`,
        name,
        input: name === "bash" ? { command: "sleep 10" } : { path: "/tmp/example" },
        ts: 5_000,
        startedAt: 5_000,
      };

      const view = renderFeed([entry], true);
      expect(view.container.textContent).not.toContain("⏱");
    },
  );
  it("omits elapsed timing from live output rows while preserving output and route inspection", () => {
    vi.useFakeTimers();
    vi.setSystemTime(727_000);
    const view = renderFeed(
      [
        {
          type: "tool-output-streaming",
          toolUseId: "one",
          toolName: "bash",
          content: "working output",
          ts: 100_000,
          startedAt: 100_000,
        },
      ],
      true,
    );
    expect(view.container.textContent).not.toContain("⏱");
    expect(screen.getByText("working output")).toBeTruthy();
    expect(screen.getByLabelText("Tool route: streaming arguments")).toBeTruthy();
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
    "hides only status representations of %j without rewriting activity",
    (status) => {
      const log: PiRpcActivityEntry[] = [
        { type: "status", status, ts: 1 },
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
        { type: "status", status: "Pi is compacting: failed", ts: 7 },
        {
          type: "tool-result",
          toolUseId: "tool",
          toolName: "bash",
          content: status,
          isError: false,
          ts: 8,
        },
        { type: "compact", id: "text", title: status, originalType: "text", ts: 9 },
        { type: "status", status: "Compaction failed; manual recovery required", ts: 10 },
        { type: "status", status: "Pi is compacting with provider diagnostics", ts: 11 },
        {
          type: "compact",
          id: "error",
          title: status,
          detail: "Compaction aborted",
          originalType: "status",
          ts: 12,
        },
      ];
      const original = structuredClone(log);

      const plan = buildActivityFeedRenderPlan(log);

      expect([...plan.hiddenStatusIndexes]).toEqual([0, 1, 2]);
      expect(plan.pairedResultIndexByToolUseIndex.get(5)).toBe(7);
      expect(plan.latestUserInputIdx).toBe(4);
      expect(log).toEqual(original);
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

  it("excludes routine status rows from visible planning without breaking tool pairing", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "status", status: "Pi run started", ts: 1 },
      { type: "tool-use", id: "tool-1", name: "bash", input: { command: "echo ok" }, ts: 2 },
      { type: "status", status: "Turn ended; awaiting Pi settlement", ts: 3 },
      {
        type: "tool-result",
        toolUseId: "tool-1",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 4,
      },
      { type: "status", status: "error: provider unavailable", ts: 5 },
      {
        type: "compact",
        id: "old-status",
        title: "Status",
        detail: "Pi low-level run ended; awaiting settlement",
        originalType: "status",
        ts: 6,
      },
    ];

    const plan = buildActivityFeedRenderPlan(log);

    expect([...plan.hiddenStatusIndexes]).toEqual([0, 2, 5]);
    expect(plan.pairedResultIndexByToolUseIndex.get(1)).toBe(3);
    expect(plan.pairedResultIndexes.has(3)).toBe(true);
  });

  it("keeps a recent session initial prompt expanded by default", () => {
    const prompt = "You are the single Pivan Kanban task-run session.\n\nTask: T0175";
    const log: PiRpcActivityEntry[] = [
      {
        type: "initial-prompt",
        text: prompt,
        source: "kanban-dispatcher",
        runId: "workflow-1",
        taskPath: "/ws/task",
        ts: 1,
      },
      { type: "text", delta: "Session started", ts: 2 },
    ];

    const { container, getByText } = renderFeed(log, false);
    const entry = container.querySelector(".pi-entry-initial-prompt");

    expect(getByText("Initial prompt")).toBeTruthy();
    expect(entry).not.toBeNull();
    expect(entry?.hasAttribute("open")).toBe(true);
    const summary = entry!.querySelector("summary")!;
    expect(summary.textContent).toContain("Initial prompt");
    expect(summary.textContent).toContain(`3 lines · ${prompt.length} chars`);
    expect(summary.textContent).not.toContain("Pivan Kanban task-run session");
    expect(entry!.querySelector(".pi-initial-prompt-body")?.textContent).toContain("Task: T0175");
    expect(container.textContent).not.toContain("Copy prompt");
    expect(container.textContent).toContain("Kanban dispatcher prompt sent to Pi RPC · workflow-1");
    expect(container.textContent).toContain("Pivan Kanban task-run session");
    expect(container.textContent).toContain("Task: T0175");
  });

  it("collapses the session initial prompt after later activity pushes it into backlog", () => {
    const prompt = "You are the single Pivan Kanban task-run session.\n\nTask: T0175";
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
    for (let i = 1; i <= 40; i += 1) {
      log.push({
        type: "compact",
        id: `compact-${i}`,
        title: `Later entry ${i}`,
        originalType: "text",
        ts: i + 1,
      });
    }

    const { container, getByText } = renderFeed(log, false);
    const entry = container.querySelector(".pi-entry-initial-prompt");

    expect(getByText("Initial prompt")).toBeTruthy();
    expect(entry).not.toBeNull();
    expect(entry?.hasAttribute("open")).toBe(false);
    const summary = entry!.querySelector("summary")!;
    expect(summary.textContent).toContain("Initial prompt");
    expect(summary.textContent).toContain(`3 lines · ${prompt.length} chars`);
    expect(summary.textContent).not.toContain("Pivan Kanban task-run session");
    expect(container.textContent).not.toContain("Pivan Kanban task-run session");
    expect(container.textContent).not.toContain("Copy prompt");

    fireEvent.click(entry!.querySelector("summary")!);

    expect(container.textContent).not.toContain("Copy prompt");
    expect(container.textContent).toContain("Task: T0175");
  });

  it("renders user input and image count without a copy prompt button", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "Follow-up λ\nsecond line", imageCount: 2, ts: 1 },
    ];
    const { container, queryByRole } = renderFeed(log, false);
    expect(container.textContent).toContain("Follow-up λ\nsecond line");
    expect(container.querySelector(".pi-entry-image-count")?.textContent).toContain("2");
    expect(queryByRole("button", { name: "Copy prompt" })).toBeNull();
  });

  it("keeps recent completed assistant messages open as markdown", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "first", ts: 1 },
      { type: "text", delta: "old reply", ts: 2 },
      { type: "user-input", text: "second", ts: 3 },
      { type: "text", delta: "latest reply", ts: 4 },
    ];

    const { container } = renderFeed(log, false);
    const entries = Array.from(container.querySelectorAll("details.pi-entry-collapsible"));

    expect(entries).toHaveLength(2);
    expect(entries[0].hasAttribute("open")).toBe(true);
    expect(entries[1].hasAttribute("open")).toBe(true);
  });

  it("collapses backlog beyond the recent 40 visible non-user entries", () => {
    const log: PiRpcActivityEntry[] = [{ type: "user-input", text: "first", ts: 0 }];
    for (let i = 1; i <= 65; i++) {
      log.push({
        type: "compact",
        id: `compact-${i}`,
        title: `Entry ${i}`,
        originalType: "text",
        ts: i,
      });
    }
    log.push({ type: "user-input", text: "second", ts: 66 });
    log.push({ type: "text", delta: "latest reply", ts: 67 });

    const { container } = renderFeed(log, false);
    const entries = Array.from(container.querySelectorAll("details.pi-entry-collapsible"));

    expect(entries).toHaveLength(66);
    expect(entries[0].hasAttribute("open")).toBe(false);
    expect(entries[25].hasAttribute("open")).toBe(false);
    expect(entries[26].hasAttribute("open")).toBe(true);
    expect(entries[64].hasAttribute("open")).toBe(true);
    expect(entries[65].hasAttribute("open")).toBe(true);
  });

  it("hides routine status-only rows while rendering assistant transcript content", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "status", status: "Pi run started", ts: 1 },
      { type: "text", delta: "Visible assistant reply", ts: 2 },
      { type: "status", status: "Pi is still active", ts: 3 },
      { type: "status", status: "Pi is still active · 12 pending", ts: 4 },
      { type: "status", status: "Turn ended; awaiting Pi settlement", ts: 5 },
      {
        type: "compact",
        id: "historical-status",
        title: "Status",
        detail: "Pi low-level run ended; awaiting settlement",
        originalType: "status",
        ts: 6,
      },
    ];

    const { container } = renderFeed(log, false);

    expect(container.textContent).toContain("Visible assistant reply");
    expect(container.textContent).not.toContain("Pi run started");
    expect(container.textContent).not.toContain("Pi is still active");
    expect(container.textContent).not.toContain("12 pending");
    expect(container.textContent).not.toContain("Turn ended; awaiting Pi settlement");
    expect(container.textContent).not.toContain("Pi low-level run ended; awaiting settlement");
  });

  it.each(["Pi is compacting", "  pI IS cOmPaCtInG\n"])(
    "hides live and retained %j statuses in the real feed while preserving diagnostics",
    (status) => {
      const log: PiRpcActivityEntry[] = [
        { type: "status", status, ts: 1 },
        {
          type: "compact",
          id: "detail",
          title: "Status",
          detail: status,
          originalType: "status",
          ts: 2,
        },
        { type: "compact", id: "fallback", title: status, originalType: "status", ts: 3 },
        { type: "text", delta: "Visible assistant reply", ts: 4 },
        { type: "tool-use", id: "tool", name: "bash", input: { command: "echo ok" }, ts: 5 },
        { type: "status", status, ts: 6 },
        {
          type: "tool-result",
          toolUseId: "tool",
          toolName: "bash",
          content: "ok",
          isError: false,
          ts: 7,
        },
        { type: "status", status: "Pi is compacting: failed", ts: 8 },
        { type: "status", status: "Compaction failed; manual recovery required", ts: 9 },
        { type: "status", status: "Provider returned a new diagnostic status", ts: 10 },
      ];

      const { container } = renderFeed(log);

      expect(screen.queryByText(status.trim(), { exact: true })).toBeNull();
      expect(container.querySelectorAll(".pi-entry-compact")).toHaveLength(0);
      expect(container.textContent).toContain("Visible assistant reply");
      expect(container.querySelectorAll("details.pi-tool-entry")).toHaveLength(1);
      expect(container.textContent).toContain("echo ok");
      expect(container.textContent).toContain("Pi is compacting: failed");
      expect(container.textContent).toContain("Compaction failed; manual recovery required");
      expect(container.textContent).toContain("Provider returned a new diagnostic status");
    },
  );

  it("preserves the exact compaction phrase in non-status transcript content", () => {
    const { container } = renderFeed([
      { type: "user-input", text: "Pi is compacting", ts: 1 },
      { type: "text", delta: "Pi is compacting", ts: 2 },
      {
        type: "compact",
        id: "retained-text",
        title: "Pi is compacting",
        originalType: "text",
        ts: 3,
      },
      { type: "tool-use", id: "tool", name: "bash", input: { command: "echo compaction" }, ts: 4 },
      {
        type: "tool-result",
        toolUseId: "tool",
        toolName: "bash",
        content: "Pi is compacting",
        isError: false,
        ts: 5,
      },
    ]);

    expect(container.querySelector(".pi-entry-user")).toHaveTextContent("Pi is compacting");
    expect(container.querySelector(".pi-entry-assistant")).toHaveTextContent("Pi is compacting");
    expect(container.querySelector(".pi-entry-compact")).toHaveTextContent("Pi is compacting");
    expect(container.querySelector(".pi-bash-result")).toHaveTextContent("Pi is compacting");
  });

  it("hides the proactive quiet check while keeping actionable and unknown statuses visible", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "status", status: "Operation aborted", ts: 1 },
      {
        type: "status",
        status:
          "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
        ts: 2,
      },
      {
        type: "status",
        status:
          "Pi RPC did not answer quiet-session reconciliation; use Ctrl+C or Escape for manual recovery if it remains unresponsive.",
        ts: 3,
      },
      { type: "status", status: "Provider returned a new diagnostic status", ts: 4 },
    ];

    const { container } = renderFeed(log, false);

    expect(container.textContent).toContain("Operation aborted");
    expect(container.textContent).not.toContain("Pi is quiet; checking RPC state");
    expect(container.textContent).toContain("Pi RPC did not answer quiet-session reconciliation");
    expect(container.textContent).toContain("manual recovery");
    expect(container.textContent).toContain("Provider returned a new diagnostic status");
  });

  it("keeps tool-use/result pairing when hidden routine statuses are interleaved", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "tool-1", name: "bash", input: { command: "echo ok" }, ts: 1 },
      { type: "status", status: "Pi low-level run ended; awaiting settlement", ts: 2 },
      {
        type: "tool-result",
        toolUseId: "tool-1",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 3,
      },
    ];

    const { container } = renderFeed(log, false);

    expect(container.textContent).toContain("Bash");
    expect(container.textContent).toContain("echo ok");
    expect(container.textContent).toContain("1 line · 2 chars");
    expect(container.textContent).not.toContain("Pi low-level run ended");
    expect(container.querySelectorAll("details.pi-tool-entry")).toHaveLength(1);
  });

  it("renders the latest ten completed assistant messages as markdown", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 25 }, (_, i) => ({
      type: "text" as const,
      delta: `reply ${i + 1}`,
      ts: i + 1,
    }));

    const { container } = renderFeed(log, false);

    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(10);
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

  it("renders questionnaire fallback without duplicate header or needs-answers meta", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "q-1",
        name: "questionnaire",
        input: {
          questions: [
            {
              id: "scope",
              label: "Scope",
              prompt: "What should be included?",
              options: [{ value: "a", label: "Answer A" }],
              allowOther: false,
            },
          ],
        },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "q-1",
        toolName: "questionnaire",
        content: "Cannot read properties of undefined (reading 'cancelled')",
        isError: true,
        ts: 2,
      },
    ];

    const { container } = renderFeed(log, false);
    const details = container.querySelector("details.pi-tool-questionnaire");

    expect(details?.hasAttribute("open")).toBe(true);
    expect(container.querySelector("summary")?.textContent).toContain("Questionnaire");
    expect(container.querySelector("summary")?.textContent).toContain("1 question");
    expect(container.textContent).not.toContain("needs answers");
    expect(container.textContent).not.toContain("Pivan fallback UI is active");
    expect(container.textContent).not.toContain("Native tool error");
    expect(container.textContent).not.toContain("Cannot read properties of undefined");
    expect(container.textContent).toContain("What should be included?");
    expect(container.querySelectorAll(".pi-questionnaire-header")).toHaveLength(0);
  });

  it("keeps native questionnaire fallback open after a few later entries", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "q-1",
        name: "questionnaire",
        input: {
          questions: [
            {
              id: "scope",
              label: "Scope",
              prompt: "What should be included?",
              options: [{ value: "a", label: "Answer A" }],
              allowOther: false,
            },
          ],
        },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "q-1",
        toolName: "questionnaire",
        content: "Cannot read properties of undefined (reading 'cancelled')",
        isError: true,
        ts: 2,
      },
    ];
    appendLaterCompactEntries(log, 3);

    const { container } = renderFeed(log, false);
    const details = container.querySelector("details.pi-tool-questionnaire");

    expect(details?.hasAttribute("open")).toBe(true);
    expect(container.textContent).toContain("What should be included?");
    expect(container.textContent).toContain("Send answers to Pi");
  });

  it("collapses stale native questionnaire fallback while preserving expansion access", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "q-1",
        name: "questionnaire",
        input: {
          questions: [
            {
              id: "scope",
              label: "Scope",
              prompt: "What should be included?",
              options: [{ value: "a", label: "Answer A" }],
              allowOther: false,
            },
          ],
        },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "q-1",
        toolName: "questionnaire",
        content: "Cannot read properties of undefined (reading 'cancelled')",
        isError: true,
        ts: 2,
      },
    ];
    appendLaterCompactEntries(log, 40);

    const { container, getByRole, queryByText } = renderFeed(log, false);
    const details = container.querySelector("details.pi-tool-questionnaire");

    expect(details).not.toBeNull();
    expect(details?.hasAttribute("open")).toBe(false);
    expect(details?.querySelector("summary")?.textContent).toContain("Questionnaire");
    expect(details?.querySelector("summary")?.textContent).toContain("1 question");
    expect(queryByText("What should be included?")).toBeNull();

    fireEvent.click(details!.querySelector("summary")!);

    expect(getByRole("radio", { name: /Answer A/ })).toBeTruthy();
    expect(container.textContent).toContain("Send answers to Pi");
  });

  it("renders Pivan questionnaire protocol messages as an answer widget", () => {
    const onSubmitAnswers = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta:
          '~~~json\n{"type":"pivan-questionnaire","title":"Clarify scope for shortcut task","questions":[{"id":"scope","label":"Scope","prompt":"What should be included?","options":[{"value":"a","label":"Answer A"}],"allowOther":false}]}\n~~~',
        ts: 1,
      },
    ];

    const { container, getByRole } = renderFeed(log, false, undefined, onSubmitAnswers);
    const details = container.querySelector("details.pi-tool-questionnaire");

    expect(details?.hasAttribute("open")).toBe(true);
    expect(container.querySelector("summary")?.textContent).toContain("Questionnaire");
    expect(container.querySelector("summary")?.textContent).toContain("1 question");
    expect(container.textContent).not.toContain("pivan-questionnaire");
    expect(container.textContent).not.toContain("Clarify scope for shortcut task");
    expect(container.textContent).toContain("What should be included?");

    fireEvent.click(getByRole("radio", { name: /Answer A/ }));
    fireEvent.click(getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]",
    );
  });

  it("retains controlled protocol questionnaire drafts across parent rerenders and clears on manual collapse", () => {
    const clearDraft = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta:
          '~~~json\n{"type":"pivan-questionnaire","questions":[{"id":"scope","label":"Scope","prompt":"What should be included?","options":[{"value":"a","label":"Answer A"}],"allowOther":true}]}\n~~~',
        ts: 1,
      },
    ];

    function ControlledFeed() {
      const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
      return (
        <ActivityFeed
          activityLog={log}
          isRunning={false}
          questionnaireDrafts={drafts}
          onQuestionnaireDraftChange={(instanceKey, draft) =>
            setDrafts((current) => ({ ...current, [instanceKey]: draft }))
          }
          onClearQuestionnaireDraft={(instanceKey) => {
            clearDraft(instanceKey);
            setDrafts((current) => {
              const next = { ...current };
              delete next[instanceKey];
              return next;
            });
          }}
        />
      );
    }

    const { container, rerender } = renderWithProviders(<ControlledFeed />, {
      store: createTestStore(),
    });

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByLabelText("Other answer for Scope"), {
      target: { value: "Remember this custom answer" },
    });
    fireEvent.change(screen.getByLabelText("Additional comments (optional)"), {
      target: { value: "Retain my general context\non two lines" },
    });
    rerender(<ControlledFeed />);

    expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue(
      "Retain my general context\non two lines",
    );
    expect(screen.getByLabelText("Other answer for Scope")).toHaveValue(
      "Remember this custom answer",
    );

    const details = container.querySelector("details.pi-tool-questionnaire") as HTMLDetailsElement;
    details.open = false;
    fireEvent(details, new Event("toggle", { bubbles: true }));

    expect(clearDraft).toHaveBeenCalledWith("protocol:0:1:part:0");

    details.open = true;
    fireEvent(details, new Event("toggle", { bubbles: true }));
    expect(screen.getByLabelText("Other answer for Scope")).toHaveValue("");
    expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue("");
  });

  it("clears controlled protocol questionnaire drafts when the entry becomes stale", () => {
    const clearDraft = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta:
          '~~~json\n{"type":"pivan-questionnaire","questions":[{"id":"scope","label":"Scope","prompt":"What should be included?","options":[{"value":"a","label":"Answer A"}],"allowOther":true}]}\n~~~',
        ts: 1,
      },
    ];

    const staleLog = [...log];
    appendLaterCompactEntries(staleLog, 40);

    function ControlledFeed({ activityLog }: { activityLog: PiRpcActivityEntry[] }) {
      const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
      return (
        <ActivityFeed
          activityLog={activityLog}
          isRunning={false}
          questionnaireDrafts={drafts}
          onQuestionnaireDraftChange={(instanceKey, draft) =>
            setDrafts((current) => ({ ...current, [instanceKey]: draft }))
          }
          onClearQuestionnaireDraft={(instanceKey) => {
            clearDraft(instanceKey);
            setDrafts((current) => {
              const next = { ...current };
              delete next[instanceKey];
              return next;
            });
          }}
        />
      );
    }

    const { rerender } = renderWithProviders(<ControlledFeed activityLog={log} />, {
      store: createTestStore(),
    });

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByLabelText("Other answer for Scope"), {
      target: { value: "Stale should clear this" },
    });
    fireEvent.change(screen.getByLabelText("Additional comments (optional)"), {
      target: { value: "Stale context should clear too" },
    });
    rerender(<ControlledFeed activityLog={staleLog} />);

    expect(clearDraft).toHaveBeenCalledWith("protocol:0:1:part:0");
    fireEvent.click(document.querySelector("details.pi-tool-questionnaire summary")!);
    expect(screen.getByLabelText("Other answer for Scope")).toHaveValue("");
    expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue("");
  });

  it.each(["manual", "stale"])(
    "isolates mixed legacy questionnaire comments and clears on %s container collapse",
    (collapse) => {
      const payload = {
        type: "repohub-questionnaire",
        questions: [{ id: "scope", label: "Scope", prompt: "Choose scope", options: ["Minimal"] }],
      };
      const block = `~~~json\n${JSON.stringify(payload)}\n~~~`;
      const log: PiRpcActivityEntry[] = [
        {
          type: "text",
          delta: `Context before\n${block}\nBetween questionnaires\n${block}`,
          ts: 1,
        },
      ];
      function ControlledFeed({ activityLog }: { activityLog: PiRpcActivityEntry[] }) {
        const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
        return (
          <ActivityFeed
            activityLog={activityLog}
            isRunning={false}
            questionnaireDrafts={drafts}
            onQuestionnaireDraftChange={(key, draft) =>
              setDrafts((current) => ({ ...current, [key]: draft }))
            }
            onClearQuestionnaireDraft={(key) =>
              setDrafts((current) => {
                const next = { ...current };
                delete next[key];
                return next;
              })
            }
          />
        );
      }
      const { container, rerender } = renderWithProviders(<ControlledFeed activityLog={log} />, {
        store: createTestStore(),
      });
      const comments = screen.getAllByLabelText("Additional comments (optional)");
      fireEvent.change(comments[0], { target: { value: "First instance only" } });
      expect(comments[1]).toHaveValue("");
      fireEvent.change(comments[1], { target: { value: "Second instance only" } });
      rerender(<ControlledFeed activityLog={log} />);
      expect(screen.getAllByLabelText("Additional comments (optional)")[0]).toHaveValue(
        "First instance only",
      );
      const outer = container.querySelector("details.pi-entry-assistant") as HTMLDetailsElement;
      if (collapse === "manual") {
        outer.open = false;
        fireEvent(outer, new Event("toggle", { bubbles: true }));
      } else {
        const staleLog = [...log];
        appendLaterCompactEntries(staleLog, 40);
        rerender(<ControlledFeed activityLog={staleLog} />);
      }
      expect(outer.open).toBe(false);
      fireEvent.click(outer.querySelector("summary")!);
      for (const details of container.querySelectorAll<HTMLDetailsElement>(
        "details.pi-tool-questionnaire",
      )) {
        if (!details.open) fireEvent.click(details.querySelector("summary")!);
      }
      for (const comment of screen.getAllByLabelText("Additional comments (optional)"))
        expect(comment).toHaveValue("");
    },
  );

  it.each(["manual", "stale"])(
    "clears native fallback comment drafts on %s collapse",
    (collapse) => {
      const payload = {
        questions: [{ id: "scope", label: "Scope", prompt: "Choose scope", options: ["Minimal"] }],
      };
      const log: PiRpcActivityEntry[] = [
        {
          type: "tool-use",
          id: "native-questionnaire",
          name: "questionnaire",
          input: payload,
          ts: 1,
        },
        {
          type: "tool-result",
          toolUseId: "native-questionnaire",
          toolName: "questionnaire",
          content: "cancelled",
          isError: true,
          ts: 2,
        },
      ];
      function ControlledFeed({ activityLog }: { activityLog: PiRpcActivityEntry[] }) {
        const [drafts, setDrafts] = useState<QuestionnaireDraftsByInstance>({});
        return (
          <ActivityFeed
            activityLog={activityLog}
            isRunning={false}
            questionnaireDrafts={drafts}
            onQuestionnaireDraftChange={(key, draft) =>
              setDrafts((current) => ({ ...current, [key]: draft }))
            }
            onClearQuestionnaireDraft={(key) =>
              setDrafts((current) => {
                const next = { ...current };
                delete next[key];
                return next;
              })
            }
          />
        );
      }
      const { container, rerender } = renderWithProviders(<ControlledFeed activityLog={log} />, {
        store: createTestStore(),
      });
      fireEvent.change(screen.getByLabelText("Additional comments (optional)"), {
        target: { value: "Native fallback context" },
      });
      rerender(<ControlledFeed activityLog={log} />);
      expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue(
        "Native fallback context",
      );
      const details = container.querySelector(
        "details.pi-tool-questionnaire",
      ) as HTMLDetailsElement;
      if (collapse === "manual") {
        details.open = false;
        fireEvent(details, new Event("toggle", { bubbles: true }));
      } else {
        const staleLog = [...log];
        appendLaterCompactEntries(staleLog, 40);
        rerender(<ControlledFeed activityLog={staleLog} />);
      }
      expect(details.open).toBe(false);
      fireEvent.click(details.querySelector("summary")!);
      expect(screen.getByLabelText("Additional comments (optional)")).toHaveValue("");
    },
  );

  it("collapses stale standalone questionnaire protocol messages until expanded", () => {
    const onSubmitAnswers = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta:
          '~~~json\n{"type":"pivan-questionnaire","title":"Clarify scope for shortcut task","questions":[{"id":"scope","label":"Scope","prompt":"What should be included?","options":[{"value":"a","label":"Answer A"}],"allowOther":false}]}\n~~~',
        ts: 1,
      },
    ];
    appendLaterCompactEntries(log, 40);

    const { container, getByRole, queryByText } = renderFeed(
      log,
      false,
      undefined,
      onSubmitAnswers,
    );
    const details = container.querySelector("details.pi-tool-questionnaire");

    expect(details).not.toBeNull();
    expect(details?.hasAttribute("open")).toBe(false);
    expect(details?.querySelector("summary")?.textContent).toContain("Questionnaire");
    expect(details?.querySelector("summary")?.textContent).toContain("1 question");
    expect(queryByText("What should be included?")).toBeNull();
    expect(container.textContent).not.toContain("pivan-questionnaire");

    fireEvent.click(details!.querySelector("summary")!);
    fireEvent.click(getByRole("radio", { name: /Answer A/ }));
    fireEvent.click(getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Questionnaire answers:\n- Scope (scope): user selected: Answer A [a]",
    );
  });

  it("renders confirmation-style protocol messages with Confirm and comment actions", () => {
    const onSubmitAnswers = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta:
          '~~~json\n{"type":"pivan-questionnaire","style":"confirmation","title":"Confirm task ticket creation","confirmLabel":"Confirm","confirmMessage":"Confirmation: create the task ticket as drafted.","questions":[{"id":"final_confirmation","label":"Create task?","prompt":"Create the task ticket as drafted?","options":[{"value":"confirm","label":"Confirm"}],"allowOther":true}]}\n~~~',
        ts: 1,
      },
    ];

    const { container, getByRole } = renderFeed(log, false, undefined, onSubmitAnswers);

    expect(container.querySelector("summary")?.textContent).toContain("Confirmation");
    expect(container.querySelector("summary")?.textContent).toContain("confirm or comment");
    expect(container.textContent).toContain("Create the task ticket as drafted?");
    expect(container.textContent).not.toContain("pivan-questionnaire");

    fireEvent.click(getByRole("button", { name: "Confirm" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Confirmation: create the task ticket as drafted.",
    );
  });

  it("preserves draft markdown around a confirmation questionnaire protocol block", () => {
    const onSubmitAnswers = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        delta: [
          "## Final draft summary",
          "",
          "- **Title/slug:** Preserve Draft with Confirmation Questionnaire",
          "- **Goal:** Keep the readable draft visible before confirmation.",
          "",
          '~~~json\n{"type":"pivan-questionnaire","style":"confirmation","title":"Hidden protocol title","confirmLabel":"Confirm","confirmMessage":"Confirmation: create the task ticket as drafted.","questions":[{"id":"final_confirmation","label":"Create task?","prompt":"Create the task ticket as drafted?","options":[{"value":"confirm","label":"Confirm","description":"Create the task ticket as drafted."}],"allowOther":true}]}\n~~~',
          "",
          "After confirmation, create the canonical task files.",
        ].join("\n"),
        ts: 1,
      },
    ];

    const { container, getByRole } = renderFeed(log, false, undefined, onSubmitAnswers);

    expect(container.textContent).toContain("Final draft summary");
    expect(container.textContent).toContain("Preserve Draft with Confirmation Questionnaire");
    expect(container.textContent).toContain("Keep the readable draft visible before confirmation.");
    expect(container.textContent).toContain("After confirmation, create the canonical task files.");
    expect(container.textContent).toContain("Create the task ticket as drafted?");
    expect(container.textContent).toContain("Comment does not confirm.");
    expect(container.textContent).not.toContain("pivan-questionnaire");
    expect(container.textContent).not.toContain("Hidden protocol title");

    fireEvent.click(getByRole("button", { name: "Confirm" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Confirmation: create the task ticket as drafted.",
    );
  });

  it("renders completed read tool calls as static inline file references", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "read-1", name: "read", input: { path: "src/App.tsx" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "read-1",
        content: "",
        isError: false,
        resultMeta: "1 line · 17 chars",
        ts: 2,
      },
    ];

    const { container, getByRole, getAllByText } = renderFeed(log, false);

    expect(container.querySelector(".pi-tool-read.pi-read-row")).not.toBeNull();
    expect(container.querySelector("details, summary, [aria-expanded]")).toBeNull();
    expect(container.querySelector(".pi-read-row")?.textContent).toContain("Read");
    expect(getAllByText("src/App.tsx")).toHaveLength(1);
    expect(getAllByText("1 line · 17 chars")).toHaveLength(1);
    expect(getByRole("button", { name: "Open read file" })).toBeDefined();
    expect(container.querySelector("[data-testid='pi-code-preview']")).toBeNull();
    expect(container.textContent).not.toContain("const app = true");
  });

  it("keeps read content outside the static completed tool entry", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "read-call-1",
        name: "read",
        input: { path: "/ws/epics/E0007/plan.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-1",
        toolName: "read",
        content: "# plan\nlarge content should stay out of the collapsed feed",
        isError: false,
        resultMeta: "2 lines · 54 chars",
        ts: 2,
      },
    ];

    const { container, getByRole } = renderFeed(log, false);

    expect(container.querySelector(".pi-tool-read.pi-read-row")).not.toBeNull();
    expect(container.querySelector(".pi-read-row")?.textContent).toContain("Read");
    expect(container.querySelector(".pi-read-row")?.textContent).toContain(
      "/ws/epics/E0007/plan.md",
    );
    expect(getByRole("button", { name: "Open read file" })).toBeDefined();
    expect(container.querySelector("details, .pi-entry-body")).toBeNull();
    fireEvent.click(container.querySelector(".pi-read-row")!);

    expect(container.textContent).not.toContain("large content should stay out");
  });

  it("keeps pending edit tool diffs collapsed by default", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "edit-pending",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "old", newText: "new" },
        ts: 1,
      },
    ];

    const { container, getByTestId, queryByTestId } = renderFeed(log, true);

    expect(container.textContent).toContain("editing…");
    expect(container.querySelector("details.pi-tool-entry")?.hasAttribute("open")).toBe(false);
    expect(queryByTestId("pi-static-diff")).toBeNull();
    fireEvent.click(container.querySelector("summary.pi-tool-summary")!);
    expect(getByTestId("pi-static-diff").getAttribute("data-language")).toBe("typescript");
  });

  it("renders new-file write results as code preview instead of empty-before diff", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "write-1",
        name: "write",
        input: { path: "src/new.ts", content: "const x = 1;" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "write-1",
        content: "ok",
        isError: false,
        diffPayload: {
          before: "",
          after: "const x = 1;",
          source: "pi-rpc",
          toolName: "write",
          hunks: [],
        },
        ts: 2,
      },
    ];

    const { container, queryByTestId, getByTestId } = renderFeed(log, false);

    expect(container.querySelector("details.pi-tool-entry")?.hasAttribute("open")).toBe(true);
    expect(queryByTestId("pi-static-diff")).toBeNull();
    expect(getByTestId("pi-code-preview").textContent).toContain("const x = 1;");
  });

  it.each(["edit", "write"])(
    "opens paired existing-file %s diffs without changing inspection routing",
    (name) => {
      const onInspectTool = vi.fn();
      const before = "const value = 8;";
      const after = "const value = 9;";
      const log: PiRpcActivityEntry[] = [
        {
          type: "tool-use",
          id: "file",
          name,
          input:
            name === "edit"
              ? { path: "example.ts", oldText: before, newText: after }
              : { path: "example.ts", content: after },
          ts: 1,
        },
        {
          type: "tool-result",
          toolUseId: "file",
          content: "ok",
          isError: false,
          ts: 2,
          diffPayload: { before, after, source: "pi-rpc", hunks: [] },
        },
      ];
      const view = renderWithProviders(
        <ActivityFeed activityLog={log} isRunning={false} onInspectTool={onInspectTool} />,
      );
      expect(view.container.querySelector("details.pi-tool-entry")).toHaveAttribute("open");
      expect(view.getByTestId("pi-static-diff")).toHaveTextContent(before);
      expect(view.getByTestId("pi-static-diff")).toHaveTextContent(after);
      expect(view.queryByTestId("pi-code-preview")).toBeNull();
      fireEvent.click(
        view.getByRole("button", {
          name: "Tool route: completed successfully. Inspect tool call in AI Trace",
        }),
      );
      expect(onInspectTool).toHaveBeenCalledWith("file");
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

  it("renders standalone edit tool-result summaries with file path and lazy diff body", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "edit-standalone",
        toolName: "edit",
        filePath: "src/App.tsx",
        content: "ok",
        isError: false,
        diffPayload: {
          before: "const value = 8;",
          after: "const value = 9;",
          source: "pi-rpc-tool-result-diff",
          hunks: [
            {
              path: "src/App.tsx",
              beforeStartLine: 1,
              beforeEndLine: 1,
              afterStartLine: 1,
              afterEndLine: 1,
              oldText: "const value = 8;",
              newText: "const value = 9;",
            },
          ],
        },
        ts: 1,
      },
    ];

    const { container, getByTestId, queryByTestId } = renderFeed(log, false);

    expect(container.textContent).toContain("src/App.tsx");
    expect(container.textContent).toContain("Tool result");
    expect(queryByTestId("pi-static-diff")).toBeNull();
    fireEvent.click(container.querySelector("summary.pi-tool-summary")!);
    expect(getByTestId("pi-static-diff").textContent).toContain("const value");
  });

  it("renders edit tool results from full-file diff payloads when available", () => {
    const before = Array.from({ length: 120 }, (_, i) => (i === 59 ? "old" : `line ${i + 1}`)).join(
      "\n",
    );
    const after = Array.from({ length: 120 }, (_, i) => (i === 59 ? "new" : `line ${i + 1}`)).join(
      "\n",
    );
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "edit-1",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "old", newText: "new" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "edit-1",
        content: "ok",
        isError: false,
        diffPayload: {
          before,
          after,
          source: "pi-rpc",
          hunks: [
            {
              path: "src/App.tsx",
              beforeStartLine: 60,
              beforeEndLine: 60,
              afterStartLine: 60,
              afterEndLine: 60,
              oldText: "old",
              newText: "new",
              matchStatus: "exact",
            },
          ],
        },
        ts: 2,
      },
    ];

    const { container, getByTestId } = renderFeed(log, false);

    expect(container.querySelector("details.pi-tool-entry")?.hasAttribute("open")).toBe(true);
    const diff = getByTestId("pi-static-diff");
    expect(diff.getAttribute("data-language")).toBe("typescript");
    expect(diff.textContent).toContain("@@ -60 +60 @@");
    expect(diff.textContent).toContain("old");
    expect(diff.textContent).toContain("new");
  });

  it("renders older completed bash tool calls as visible summaries with lazy result details", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 1 },
      { type: "tool-result", toolUseId: "bash-1", content: "ok\ndone", isError: false, ts: 2 },
      { type: "tool-use", id: "read-1", name: "read", input: { path: "example.ts" }, ts: 3 },
      { type: "tool-result", toolUseId: "read-1", content: "file", isError: false, ts: 4 },
    ];

    const { container } = renderFeed(log, false);

    expect(container.querySelector(".pi-tool-bash")).not.toBeNull();
    expect(container.querySelector("details.pi-tool-entry")?.hasAttribute("open")).toBe(false);
    expect(container.querySelector("summary.pi-tool-summary")?.textContent).toContain("Bash");
    expect(container.querySelector("summary.pi-tool-summary")?.textContent).toContain("npm test");
    expect(container.querySelector("summary.pi-tool-summary")?.textContent).toContain(
      "2 lines · 7 chars",
    );
    expect(container.querySelector(".pi-bash-command")).toBeNull();
    expect(container.textContent).not.toContain("ok\ndone");

    fireEvent.click(container.querySelector("summary.pi-tool-summary")!);

    expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ npm test");
    expect(container.textContent).toContain("ok\ndone");
  });

  it("renders streaming bash tool calls as command cards", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "bash",
        partialArgs: '{"command":"npm test',
        ts: 1,
      },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-bash")).not.toBeNull();
    expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ npm test");
    expect(container.textContent).toContain("streaming…");
  });

  it("replaces completed streamed tool calls with an open recent completed result", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "bash",
        partialArgs: '{"command":"npm test -- --runInBand"}',
        ts: 1,
      },
      {
        type: "tool-use",
        id: "s1",
        name: "bash",
        input: { command: "npm test -- --runInBand" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "s1",
        toolName: "bash",
        content: "ok\ndone",
        isError: false,
        ts: 3,
      },
    ];

    const { container } = renderFeed(log, false);
    const completedTool = container.querySelector("details.pi-tool-entry.pi-tool-bash");

    expect(container.textContent).not.toContain("streaming…");
    expect(completedTool?.hasAttribute("open")).toBe(true);
    expect(completedTool?.querySelector("summary")?.textContent).toContain("Bash");
    expect(completedTool?.querySelector("summary")?.textContent).toContain(
      "npm test -- --runInBand",
    );
    expect(completedTool?.querySelector("summary")?.textContent).toContain("2 lines · 7 chars");
    expect(container.querySelector(".pi-bash-command")?.textContent).toBe(
      "$ npm test -- --runInBand",
    );
    expect(container.textContent).toContain("ok\ndone");
  });

  it("renders streaming write tool calls with a lightweight content preview", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: '{"path":"src/new.ts","content":"const x = 1;',
        ts: 1,
      },
    ];

    const { container, getByTestId } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-write")).not.toBeNull();
    expect(container.textContent).toContain("src/new.ts");
    expect(getByTestId("pi-code-preview").textContent).toContain("const x = 1;");
  });

  it("renders streaming edit tool calls with snippet diff preview", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "edit",
        partialArgs: '{"path":"src/App.tsx","oldText":"old","newText":"new',
        ts: 1,
      },
    ];

    const { container, getByTestId } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-edit")).not.toBeNull();
    expect(container.textContent).toContain("src/App.tsx");
    expect(container.textContent).toContain("1 edit");
    expect(getByTestId("pi-static-diff").textContent).toContain("old");
    expect(getByTestId("pi-static-diff").textContent).toContain("new");
  });

  it("auto-follows inside a growing streaming write preview while pinned", async () => {
    const initialLog: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: JSON.stringify({ path: "src/new.ts", content: "line 1\n" }),
        ts: 1,
      },
    ];
    const { rerender, getByTestId } = renderFeed(initialLog, true);
    const preview = getByTestId("pi-code-preview") as HTMLDivElement;

    setScrollMetrics(preview, 400, 120);
    await act(async () => {
      await flushAnimationFrames();
    });
    preview.scrollTop = 280;
    fireEvent.scroll(preview);

    const grownLog: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: JSON.stringify({
          path: "src/new.ts",
          content: Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n"),
        }),
        ts: 2,
      },
    ];
    setScrollMetrics(preview, 900, 120);
    rerender(<ActivityFeed activityLog={grownLog} isRunning />);
    await triggerResizeObservers();

    expect(preview.scrollTop).toBe(780);
  });

  it("preserves manual scrollback inside a growing streaming write preview", async () => {
    const initialLog: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: JSON.stringify({ path: "src/new.ts", content: "line 1\n" }),
        ts: 1,
      },
    ];
    const { rerender, getByTestId } = renderFeed(initialLog, true);
    const preview = getByTestId("pi-code-preview") as HTMLDivElement;

    setScrollMetrics(preview, 400, 120);
    await act(async () => {
      await flushAnimationFrames();
    });
    preview.scrollTop = 280;
    fireEvent.scroll(preview);
    preview.scrollTop = 120;
    fireEvent.scroll(preview);

    const grownLog: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: JSON.stringify({
          path: "src/new.ts",
          content: Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n"),
        }),
        ts: 2,
      },
    ];
    setScrollMetrics(preview, 900, 120);
    rerender(<ActivityFeed activityLog={grownLog} isRunning />);
    await triggerResizeObservers();

    expect(preview.scrollTop).toBe(120);
  });

  it("renders completed thinking as markdown before the whole turn ends", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "second", ts: 3 },
      { type: "thinking", delta: "**done thinking**", ts: 5, complete: true },
      { type: "thinking", delta: "streaming thinking", ts: 6 },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(1);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(1);
  });

  it("renders HTML-comment-looking thinking artifacts literally", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "thinking",
        delta: "<!-- —>\nConfirming auto-commit for state changes",
        ts: 5,
        complete: true,
      },
    ];

    const { container, getByText } = renderFeed(log, false);

    expect(getByText("Confirming auto-commit for state changes")).toBeTruthy();
    expect(container.textContent).toContain("<!-- —>");
  });

  it("expands only the latest completed thinking slot", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 5 }, (_, i) => ({
      type: "thinking" as const,
      delta: `thinking ${i + 1}`,
      ts: i + 1,
      complete: true,
    }));

    const { container } = renderFeed(log, false);
    const thinkingEntries = Array.from(
      container.querySelectorAll<HTMLDetailsElement>("details.pi-entry-thinking"),
    );

    expect(thinkingEntries).toHaveLength(5);
    expect(thinkingEntries.map((entry) => entry.hasAttribute("open"))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(container.textContent).not.toContain("thinking 1");
    fireEvent.click(thinkingEntries[0].querySelector("summary")!);
    expect(container.textContent).toContain("thinking 1");
    expect(container.textContent).toContain("thinking 5");
  });

  it("keeps loose markdown lists compact in completed assistant output", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        ts: 1,
        delta:
          "- **Advanced LLM auto-learn memory is now accessible**\n\n  - Active advanced card panel shows an **Auto-learn memory** box.\n  - Added buttons:\n\n    - **Open memory file**\n    - **Reveal in Finder**",
      },
    ];

    const { container } = renderFeed(log, false);
    const markdownBody = container.querySelector(".pi-entry-markdown");

    expect(markdownBody).not.toBeNull();
    expect(markdownBody?.querySelectorAll("li")).toHaveLength(5);
    expect(markdownBody?.querySelector("li > strong")?.textContent).toContain(
      "Advanced LLM auto-learn memory",
    );
    expect(markdownBody?.querySelector("pre")).toBeNull();

    expect(appCssSource).toMatch(/\.pi-entry-markdown\s*\{[^}]*white-space:\s*normal;/);
    expect(appCssSource).toMatch(/\.pi-entry-markdown li > p\s*\{[^}]*margin:\s*0;/);
    expect(appCssSource).toMatch(
      /\.pi-entry-markdown li > p:first-child\s*\{[^}]*display:\s*inline;/,
    );
  });

  it("renders markdown only for the latest ten completed assistant messages", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 22 }, (_, i) => ({
      type: "text" as const,
      ts: i + 1,
      delta: `message ${i + 1} **bold** [link](https://example.com/${i + 1})`,
    }));

    const { container } = renderFeed(log, false);
    const markdownBodies = Array.from(container.querySelectorAll(".pi-entry-markdown"));

    expect(markdownBodies).toHaveLength(10);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(0);
    expect(markdownBodies[0].textContent).toBe("message 13 bold link");
    expect(markdownBodies[9].textContent).toBe("message 22 bold link");

    fireEvent.click(container.querySelector("summary.pi-entry-summary")!);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toContain("message 1 **bold**");
  });

  it("renders initial prompt body as markdown with headings, lists, code, and links", () => {
    const prompt = [
      "# Task prompt",
      "",
      "This is the **prompt** body.",
      "",
      "- Item one",
      "- Item two",
      "",
      "Inline `code` and [a link](https://example.com).",
      "",
      "```",
      "const x = 1;",
      "```",
    ].join("\n");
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

    const { container, getByText } = renderFeed(log, false);

    expect(container.querySelector(".pi-initial-prompt-body > .pi-entry-markdown")).not.toBeNull();
    expect(container.querySelector(".pi-initial-prompt-body > .pi-entry-pre")).toBeNull();

    expect(container.querySelector("h3")?.textContent).toBe("Task prompt");
    expect(getByText("Item one")).toBeTruthy();
    expect(getByText("Item two")).toBeTruthy();
    expect(container.querySelector("code")?.textContent).toBe("code");
    expect(container.querySelector(".pi-entry-markdown-code")?.textContent).toContain(
      "const x = 1;",
    );

    expect(container.querySelector(".pi-entry-markdown strong")?.textContent).toBe("prompt");

    const linkButton = getByText("a link");
    expect(linkButton.tagName).toBe("BUTTON");
    expect(linkButton.classList.contains("pi-markdown-link-button")).toBe(true);
  });

  it("renders initial-prompt markdown without a copy prompt button", () => {
    const rawPrompt =
      "## Exact\n\n`copy` me **verbatim**.\n- no markdown transform\n\n```\nfenced\n```";
    const log: PiRpcActivityEntry[] = [
      {
        type: "initial-prompt",
        text: rawPrompt,
        source: "kanban-dispatcher",
        runId: "workflow-1",
        taskPath: "/ws/task",
        ts: 1,
      },
    ];

    const { container, queryByRole } = renderFeed(log, false);

    expect(queryByRole("button", { name: "Copy prompt" })).toBeNull();
    expect(container.textContent).toContain("verbatim");
    expect(container.textContent).toContain("fenced");
    expect(container.textContent).toContain("Kanban dispatcher prompt sent to Pi RPC · workflow-1");
  });

  it("does not mount markdown body for backlog-collapsed initial prompt until opened", () => {
    const prompt = "# Hidden\n\n- buried content";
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
    for (let i = 1; i <= 40; i += 1) {
      log.push({
        type: "compact",
        id: `compact-${i}`,
        title: `Later entry ${i}`,
        originalType: "text",
        ts: i + 1,
      });
    }

    const { container, getByText } = renderFeed(log, false);
    const entry = container.querySelector(".pi-entry-initial-prompt");

    expect(entry?.hasAttribute("open")).toBe(false);

    expect(container.querySelector(".pi-initial-prompt-body .pi-entry-markdown")).toBeNull();
    expect(container.querySelector(".pi-initial-prompt-body .pi-entry-pre")).toBeNull();
    expect(entry!.querySelector("summary")?.textContent).not.toContain("buried content");
    expect(container.textContent).not.toContain("buried content");

    fireEvent.click(entry!.querySelector("summary")!);

    expect(container.querySelector(".pi-initial-prompt-body > .pi-entry-markdown")).not.toBeNull();
    expect(getByText("buried content")).toBeTruthy();
    expect(container.querySelector("h3")?.textContent).toBe("Hidden");
  });

  it("renders external and workspace Pi markdown links as clickable buttons", () => {
    const onOpenMarkdownLink = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        ts: 1,
        delta:
          "Open [external](https://example.com), [workspace](epics/E0007/README.md), and [file](file:///Users/eyeone/IdeaProjects/pivan-workspace/README.md).",
      },
    ];

    const { getByText } = renderFeed(log, false, onOpenMarkdownLink);

    fireEvent.click(getByText("external"));
    fireEvent.click(getByText("workspace"));
    fireEvent.click(getByText("file"));

    expect(onOpenMarkdownLink).toHaveBeenCalledTimes(3);
    expect(onOpenMarkdownLink).toHaveBeenNthCalledWith(1, "https://example.com");
    expect(onOpenMarkdownLink).toHaveBeenNthCalledWith(2, "epics/E0007/README.md");
    expect(onOpenMarkdownLink).toHaveBeenNthCalledWith(
      3,
      "file:///Users/eyeone/IdeaProjects/pivan-workspace/README.md",
    );
  });

  it("autolinks raw GitHub PR URLs in completed assistant output", () => {
    const onOpenMarkdownLink = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        ts: 1,
        delta: "PR merged: https://github.com/OWNER/repohub-gui/pull/64.",
      },
    ];

    const { container, getByText } = renderFeed(log, false, onOpenMarkdownLink);
    const rawUrl = getByText("https://github.com/OWNER/repohub-gui/pull/64");

    expect(rawUrl.tagName).toBe("BUTTON");
    expect(rawUrl.classList.contains("pi-markdown-link-button")).toBe(true);
    expect(container.textContent).toContain("pull/64.");

    fireEvent.click(rawUrl);

    expect(onOpenMarkdownLink).toHaveBeenCalledOnce();
    expect(onOpenMarkdownLink).toHaveBeenCalledWith("https://github.com/OWNER/repohub-gui/pull/64");
  });

  it("renders recent open compact hydration affordance and hydrated inline content", () => {
    const onHydrate = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "text:1",
        title: "Assistant",
        detail: "short preview",
        meta: "20 chars",
        originalType: "text",
        ts: 1,
        hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 1, messageId: "m1" },
      },
      {
        type: "compact",
        id: "thinking:2",
        title: "Thinking",
        originalType: "thinking",
        ts: 2,
        hydrateStatus: "loaded",
        hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 2, messageId: "m2" },
        hydratedEntry: { type: "thinking", delta: "full thinking", ts: 2, complete: true },
      },
    ];

    const { getByText } = renderFeed(log, false, undefined, undefined, onHydrate);

    fireEvent.click(getByText("Expand original"));

    expect(onHydrate).toHaveBeenCalledWith("text:1");
    expect(getByText("Original entry")).toBeTruthy();
    expect(getByText("full thinking")).toBeTruthy();
  });

  it.each(["text", "initial-prompt", "user-input"])(
    "hydrates compact %s rows on open before a ref has been restored",
    (originalType) => {
      const onHydrate = vi.fn();
      const log: PiRpcActivityEntry[] = [
        {
          type: "compact",
          id: "text:old-missing-ref",
          title: "Assistant",
          detail: "recoverable preview",
          meta: "20 chars",
          originalType,
          ts: 1,
        },
        { type: "user-input", text: "next turn", ts: 2 },
      ];
      appendLaterCompactEntries(log, 45);

      const { getByText, queryByText } = renderFeed(
        log,
        false,
        undefined,
        undefined,
        onHydrate,
        undefined,
        undefined,
        () => true,
      );
      const details = getByText("Assistant").closest("details") as HTMLDetailsElement;

      expect(details.open).toBe(false);
      expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();

      details.open = true;
      fireEvent(details, new Event("toggle"));

      expect(onHydrate).toHaveBeenCalledWith("text:old-missing-ref");
      expect(within(details).getByText("Expand original")).toBeTruthy();
      expect(queryByText("Original content unavailable.")).toBeNull();
    },
  );

  it("keeps collapsed compact hydrate refs mounted as summaries until opened", () => {
    const onHydrate = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "text:old",
        title: "Assistant",
        detail: "short preview",
        meta: "20 chars",
        originalType: "text",
        ts: 1,
        hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 1, messageId: "m1" },
      },
      { type: "user-input", text: "next turn", ts: 2 },
    ];
    appendLaterCompactEntries(log, 45);

    const { getByText } = renderFeed(log, false, undefined, undefined, onHydrate);
    const details = getByText("Assistant").closest("details") as HTMLDetailsElement;

    expect(details.open).toBe(false);
    expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
    expect(getByText("short preview")).toBeTruthy();

    details.open = true;
    fireEvent(details, new Event("toggle"));

    fireEvent.click(getByText("Expand original"));
    expect(onHydrate).toHaveBeenCalledWith("text:old");
    expect(details.querySelector(".pi-compact-hydration-body")).not.toBeNull();

    details.open = false;
    fireEvent(details, new Event("toggle"));

    expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
  });

  it("unmounts and releases hydrated compact original content when a collapsed row closes", () => {
    const onRelease = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "thinking:old",
        title: "Thinking",
        detail: "short thought",
        originalType: "thinking",
        ts: 1,
        hydrateStatus: "loaded",
        hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 2, messageId: "m2" },
        hydratedEntry: { type: "thinking", delta: "full thinking", ts: 1, complete: true },
      },
      { type: "user-input", text: "next turn", ts: 2 },
    ];
    appendLaterCompactEntries(log, 45);

    const { getByText, queryByText } = renderFeed(
      log,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      onRelease,
    );
    const details = getByText("Thinking").closest("details") as HTMLDetailsElement;

    expect(details.open).toBe(false);
    expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
    expect(queryByText("Original entry")).toBeNull();
    expect(queryByText("full thinking")).toBeNull();

    details.open = true;
    fireEvent(details, new Event("toggle"));

    expect(getByText("Original entry")).toBeTruthy();
    expect(getByText("full thinking")).toBeTruthy();

    details.open = false;
    fireEvent(details, new Event("toggle"));

    expect(details.querySelector(".pi-compact-hydration-body")).toBeNull();
    expect(queryByText("Original entry")).toBeNull();
    expect(queryByText("full thinking")).toBeNull();
    expect(onRelease).toHaveBeenCalledWith("thinking:old");
  });

  it("releases an open compact original when the mounted transcript becomes hidden", () => {
    const onRelease = vi.fn();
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
        <ActivityFeed activityLog={log} isRunning={false} onReleaseCompactEntry={onRelease} />
      </Activity>
    );
    const { rerender } = renderWithProviders(feed("visible"), { store: createTestStore() });
    const details = screen.getByText("Retained thinking").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Original entry")).toBeVisible();
    onRelease.mockClear();

    rerender(feed("hidden"));
    expect(details).toBeInTheDocument();
    expect(details).not.toBeVisible();
    expect(onRelease).toHaveBeenCalledExactlyOnceWith("thinking:retained");
  });

  it("does not activate unsafe or code-block Pi markdown links", () => {
    const onOpenMarkdownLink = vi.fn();
    const log: PiRpcActivityEntry[] = [
      {
        type: "text",
        ts: 1,
        delta:
          "[unsafe](javascript:alert(1))\n\n```\n[code](https://example.com/code)\nraw https://example.com/code\n```\n\n[safe](https://example.com/safe)",
      },
    ];

    const { container, getByText } = renderFeed(log, false, onOpenMarkdownLink);

    expect(getByText("unsafe").tagName).toBe("SPAN");
    expect(container.querySelector(".pi-entry-markdown-code")?.textContent).toContain(
      "[code](https://example.com/code)\nraw https://example.com/code",
    );

    fireEvent.click(getByText("safe"));

    expect(onOpenMarkdownLink).toHaveBeenCalledOnce();
    expect(onOpenMarkdownLink).toHaveBeenCalledWith("https://example.com/safe");
  });
});
