import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import piMarkdownTables from "./fixtures/piMarkdownTables.md?raw";
import { CockpitAiTracePane } from "../features/cockpit/ui/CockpitAiTracePane";
import { createPiMarkdownFileReferenceResolver } from "../features/session-interaction/domain/piMarkdown";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import type { AiActivityCategory } from "../features/cockpit/domain/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { installClipboardMock, renderWithProviders } from "./test-utils";
import { openFile } from "../features/editor/commands";
import { classifyCockpitAiToolName, type CockpitAiToolGroups } from "../shared/cockpitAiToolGroups";
import { formatAiActivityRecordedTime } from "../features/cockpit/ui/aiActivityTime";

vi.mock("../features/editor/commands", () => ({
  openFile: vi.fn((payload) => ({ type: "tabs/openFile", payload })),
}));

function renderAiTracePane({
  activityLog,
  selectedIndex = 0,
  enabledCategories = { assistant: true, thinking: true, tool: true, operator: false },
  toolGroups,
  overrides = {},
}: {
  activityLog: PiRpcActivityEntry[];
  selectedIndex?: number;
  enabledCategories?: Record<AiActivityCategory, boolean>;
  toolGroups?: CockpitAiToolGroups;
  overrides?: Partial<ComponentProps<typeof CockpitAiTracePane>>;
}) {
  const browser = deriveAiActivityBrowser(activityLog);
  const { tool, ...messageCategories } = enabledCategories;
  const groups = toolGroups ?? { read: tool, write: tool, other: tool };
  const browsable = browser.items.filter((item) =>
    item.kind === "tool"
      ? groups[classifyCockpitAiToolName(item.name)]
      : messageCategories[item.category],
  );
  const selected = browsable[selectedIndex] ?? null;
  const props: ComponentProps<typeof CockpitAiTracePane> = {
    aiActivityBrowser: browser,
    aiActivityEnabledCategories: messageCategories,
    setAiActivityCategoryEnabled: vi.fn(),
    aiToolGroupsEnabled: groups,
    aiToolGroupCounts: browser.toolGroupCounts,
    setAiToolGroupEnabled: vi.fn(),
    aiMessageCounts: browser.counts,
    browsableAiMessages: browsable,
    selectedAiMessage: selected,
    selectedAiMessageIsStreaming: false,
    selectedAiMessagePosition: selected ? selectedIndex + 1 : 0,
    isAiPinnedToLatest: selectedIndex === 0,
    isShowingLatestAiMessage: selectedIndex === 0,
    hasOlderAiMessage: selectedIndex < browsable.length - 1,
    hasNewerAiMessage: selectedIndex > 0,
    browseAiMessage: vi.fn(),
    pinLatestAiMessage: vi.fn(),
    isLivePiRpcRunning: false,
    piRpcActivityLog: activityLog,
    onHydrateCompactEntry: vi.fn(),
    onOpenMarkdownLink: vi.fn(),
    ...overrides,
  };

  return { ...renderWithProviders(<CockpitAiTracePane {...props} />), props, browser, browsable };
}

describe("CockpitAiTracePane tool types and recorded time", () => {
  const log: PiRpcActivityEntry[] = [
    { type: "text", traceId: "a", delta: "assistant text", ts: 1_700_000_000_000 },
    { type: "thinking", traceId: "t", delta: "thought", complete: true, ts: 1_700_000_001_000 },
    { type: "user-input", traceId: "u", text: "operator text", ts: 1_700_000_002_000 },
    { type: "tool-use", id: "x", name: "bash", input: { command: "ls" }, ts: 1_700_000_003_000 },
  ];
  const allOn = { assistant: true, thinking: true, tool: true, operator: true };

  it("shows Read, Write/Edit and Other tools as top-level checkboxes with counts and no Tool Calls checkbox", () => {
    const setGroup = vi.fn();
    renderAiTracePane({
      activityLog: log,
      enabledCategories: { ...allOn, tool: false },
      toolGroups: { read: false, write: true, other: false },
      overrides: { setAiToolGroupEnabled: setGroup },
    });
    expect(screen.queryByRole("checkbox", { name: /Tool Calls/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Tool types")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Read 0" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Write/Edit 0" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Other tools 1" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Other tools 1" }));
    expect(setGroup).toHaveBeenCalledWith("other", true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Write/Edit 0" }));
    expect(setGroup).toHaveBeenCalledWith("write", false);
  });

  it("keeps the tool type controls in the empty view", () => {
    renderAiTracePane({ activityLog: [], enabledCategories: { ...allOn, tool: false } });
    for (const name of ["Read 0", "Write/Edit 0", "Other tools 0"]) {
      expect(screen.getByRole("checkbox", { name })).toBeInTheDocument();
    }
  });

  it.each([0, 1, 2, 3])("shows the recorded local date and time for entry %i", (index) => {
    const { browsable, container } = renderAiTracePane({
      activityLog: log,
      enabledCategories: allOn,
      selectedIndex: index,
    });
    const expected = formatAiActivityRecordedTime(browsable[index].ts);
    const time = container.querySelector("time");
    expect(time).toHaveTextContent(expected!.label);
    expect(time).toHaveAttribute("dateTime", expected!.iso);
  });

  it("renders epoch zero and reports malformed timestamps as unavailable", () => {
    const zero = renderAiTracePane({
      activityLog: [{ type: "text", traceId: "z", delta: "zero", ts: 0 }],
    });
    expect(zero.container.querySelector("time")).toHaveAttribute(
      "dateTime",
      "1970-01-01T00:00:00.000Z",
    );
    zero.unmount();
    renderAiTracePane({
      activityLog: [{ type: "text", traceId: "bad", delta: "bad", ts: Number.NaN }],
    });
    expect(screen.getByText("Recorded time unavailable")).toBeInTheDocument();
    expect(document.querySelector("time")).toBeNull();
  });
});

describe("CockpitAiTracePane", () => {
  it("copies only the selected loaded original after browsing away from another reply", async () => {
    const { writeText } = installClipboardMock();
    const reply = "**Saved reply**\n\n```\n  echo exact\n```\n";
    const compact: PiRpcActivityEntry = {
      type: "compact",
      id: "compact-copy",
      title: "Assistant",
      originalType: "text",
      detail: "```\npreview only\n```",
      hydratedEntry: { type: "text", delta: reply, ts: 1 },
      ts: 1,
    };
    const view = renderAiTracePane({
      activityLog: [compact, { type: "text", delta: "**Current reply**", ts: 2 }],
    });
    const message = screen.getByRole("button", { name: "Copy message" });
    expect(message.closest(".cockpit-session-widget-header")).toContainElement(
      screen.getByRole("heading", { name: "AI Trace" }),
    );
    fireEvent.click(message);
    expect(await screen.findByText("Copied")).toBeVisible();
    view.rerender(
      <CockpitAiTracePane
        {...view.props}
        selectedAiMessage={view.browsable[1]}
        selectedAiMessagePosition={2}
        isAiPinnedToLatest={false}
        isShowingLatestAiMessage={false}
      />,
    );
    expect(screen.queryByText("Copied")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText.mock.calls).toEqual([["**Current reply**"], [reply], ["  echo exact"]]);
    expect(await screen.findAllByText("Copied")).toHaveLength(2);
    expect(view.props.browseAiMessage).not.toHaveBeenCalled();
  });

  it.each<{ name: string; entry: PiRpcActivityEntry; streaming?: boolean }>([
    { name: "live preview", entry: { type: "text", delta: "```\nx\n```", ts: 1 }, streaming: true },
    {
      name: "unfinished reply",
      entry: { type: "text", delta: "```\nx\n```", ts: 1, assistantMessage: { finalized: false } },
    },
    { name: "empty reply", entry: { type: "text", delta: " ", ts: 1 } },
    {
      name: "diagnostic",
      entry: { type: "status", status: "connection retry", debugOnly: true, ts: 1 },
    },
    { name: "thinking", entry: { type: "thinking", delta: "```\nx\n```", complete: true, ts: 1 } },
    { name: "operator", entry: { type: "user-input", text: "```\nx\n```", ts: 1 } },
    {
      name: "tool",
      entry: { type: "tool-use", id: "bash", name: "bash", input: { command: "echo ok" }, ts: 1 },
    },
    {
      name: "compact preview",
      entry: {
        type: "compact",
        id: "missing",
        title: "Assistant",
        originalType: "text",
        detail: "```\nx\n```",
        ts: 1,
      },
    },
  ])("offers no copy actions for $name", ({ entry, streaming }) => {
    const { props } = renderAiTracePane({
      activityLog: [entry],
      enabledCategories: { assistant: true, thinking: true, operator: true, tool: true },
      overrides: { selectedAiMessageIsStreaming: streaming ?? false },
    });
    expect(props.selectedAiMessage).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Copy (message|code)$/ })).toBeNull();
  });
  it.each([
    { toolName: "bash", durationMs: 1250, label: "1.3 s", isError: false },
    { toolName: "read", durationMs: 0, label: "0 ms", isError: false },
    { toolName: "custom_tool", durationMs: 65_000, label: "1m 05s", isError: true },
    { toolName: "bash", durationMs: 3_660_000, label: "1h 1m", isError: false },
    { toolName: "bash", durationMs: 12.5, label: "13 ms", isError: false },
  ])(
    "shows recorded elapsed metadata for $toolName ($label) without replacing result/status",
    ({ toolName, durationMs, label, isError }) => {
      const { container } = renderAiTracePane({
        activityLog: [
          {
            type: "tool-use",
            id: "timed",
            name: toolName,
            input: { path: "/fixture/plan.md", command: "echo ok" },
            ts: 1,
          },
          {
            type: "tool-result",
            toolUseId: "timed",
            toolName,
            content: "output intact",
            filePath: toolName === "read" ? "/fixture/plan.md" : undefined,
            isError,
            ts: 2,
            durationMs,
            durationBasis: "native-execution",
          },
        ],
      });
      expect(screen.getByLabelText(`Elapsed time (native execution): ${label}`)).toHaveTextContent(
        `Elapsed: ${label}`,
      );
      expect(screen.getByText("Input")).toBeInTheDocument();
      expect(screen.getByText("Result")).toBeInTheDocument();
      expect(container.querySelector(".task-cockpit-ai-message-status")).toHaveTextContent(
        isError ? "error" : "done",
      );
      if (toolName === "read") expect(container.querySelector(".pi-read-row")).not.toBeNull();
      else expect(screen.getByText("output intact")).toBeInTheDocument();
      const typeLabel = toolName === "read" ? "Read 1" : "Other tools 1";
      expect(screen.getByRole("checkbox", { name: typeLabel })).toBeChecked();
    },
  );

  it.each([undefined, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "adds no placeholder for legacy/invalid timing %s",
    (durationMs) => {
      renderAiTracePane({
        activityLog: [
          {
            type: "tool-use",
            id: "legacy",
            name: "bash",
            input: { command: "echo legacy" },
            ts: 1,
          },
          {
            type: "tool-result",
            toolUseId: "legacy",
            content: "legacy output",
            isError: false,
            ts: 9999,
            durationMs,
          },
        ],
      });
      expect(screen.queryByText(/Elapsed/)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Elapsed time/)).not.toBeInTheDocument();
      expect(screen.getByText("legacy output")).toBeInTheDocument();
    },
  );

  it.each([false, true])(
    "shows compact recorded timing without hydration and native upgrade hydrated=%s",
    (hydrated) => {
      const { props } = renderAiTracePane({
        activityLog: [
          {
            type: "compact",
            originalType: "tool-result",
            id: "compact",
            toolUseId: "timed",
            toolName: "bash",
            title: "Result: bash",
            detail: "retained output",
            ts: 2,
            durationMs: 12,
            durationBasis: "observed",
            hydrateRef: { sessionPath: "/sessions/a.jsonl", lineNumber: 2 },
            ...(hydrated
              ? {
                  hydratedEntry: {
                    type: "tool-result" as const,
                    toolUseId: "timed",
                    content: "original output",
                    isError: false,
                    ts: 2,
                    durationMs: 1000,
                    durationBasis: "native-execution" as const,
                  },
                }
              : {}),
          },
        ],
      });
      const label = hydrated
        ? "Elapsed time (native execution): 1.0 s"
        : "Elapsed time (observed): 12 ms";
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "title",
        expect.stringContaining(hydrated ? "native tool execution" : "observed tool"),
      );
      expect(props.onHydrateCompactEntry).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
      if (!hydrated)
        expect(screen.getAllByRole("status")[0]).toHaveTextContent("Loading original…");
    },
  );

  it("does not add elapsed metadata to a running tool", () => {
    renderAiTracePane({
      activityLog: [{ type: "tool-use", id: "running", name: "bash", input: {}, ts: 1 }],
    });
    expect(screen.queryByText(/Elapsed/)).not.toBeInTheDocument();
    expect(screen.getByText("Waiting for Pi RPC result…")).toBeInTheDocument();
  });

  it("renders completed quotations in Debug but preserves streaming source", () => {
    const text = "> **Quote**\n> - item";
    const completed = renderAiTracePane({ activityLog: [{ type: "text", delta: text, ts: 1 }] });
    expect(completed.container.querySelector("blockquote li")).toHaveTextContent("item");
    completed.unmount();
    const streaming = renderAiTracePane({
      activityLog: [{ type: "text", delta: text, ts: 1 }],
      overrides: { selectedAiMessageIsStreaming: true, isLivePiRpcRunning: true },
    });
    expect(streaming.container.querySelector("blockquote")).toBeNull();
    expect(streaming.container.querySelector("pre")?.textContent).toBe(text);
  });
  it("renders completed tables through the real Debug body while preserving filters and streaming text", () => {
    const completed = renderAiTracePane({
      activityLog: [{ type: "text", delta: piMarkdownTables, ts: 1 }],
    });
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "16.1 GiB" })).toHaveStyle({ textAlign: "right" });
    expect(screen.getByRole("checkbox", { name: /Assistant/ })).toBeChecked();
    completed.unmount();
    const streaming = renderAiTracePane({
      activityLog: [{ type: "text", delta: piMarkdownTables, ts: 1 }],
      overrides: { selectedAiMessageIsStreaming: true, isLivePiRpcRunning: true },
    });
    expect(screen.queryByRole("table")).toBeNull();
    expect(streaming.container.querySelector("pre")?.textContent).toBe(piMarkdownTables);
  });
  it("shows the fourth unchecked control with no activity and permits an operator-only empty view", () => {
    const { props } = renderAiTracePane({ activityLog: [] });
    expect(screen.getByRole("checkbox", { name: "Operator messages 0" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Operator messages 0" }));
    expect(props.setAiActivityCategoryEnabled).toHaveBeenCalledWith("operator", true);
    expect(screen.getByText(/No activity captured/)).toBeInTheDocument();
  });

  it.each([false, true])(
    "presents captured operator text as nonstreaming and labels prior=%s correctly",
    (prior) => {
      const { container } = renderAiTracePane({
        activityLog: [
          {
            type: "initial-prompt",
            source: "manual",
            text: "# Initial 🧭\n\n**Multiline** operator text",
            ts: 1,
          },
          { type: "user-input", text: "Follow-up operator text", ts: 2 },
        ],
        selectedIndex: prior ? 1 : 0,
        enabledCategories: { assistant: false, thinking: false, tool: false, operator: true },
        overrides: { isLivePiRpcRunning: true },
      });
      expect(
        screen.getByText(
          prior ? /Browsing a prior captured operator message/ : /Newest captured operator message/,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/thinking output|Live preview/)).not.toBeInTheDocument();
      expect(container.querySelector(".task-cockpit-ai-message-rich")).not.toBeNull();
      expect(screen.getByRole("checkbox", { name: "Operator messages 2" })).toBeChecked();
      if (prior) expect(screen.getByRole("heading", { name: "Initial 🧭" })).toBeInTheDocument();
    },
  );

  it("identifies compact operator summaries without unsupported hydration and handles empty captured bodies", () => {
    const enabledCategories = { assistant: false, thinking: false, tool: false, operator: true };
    const view = renderAiTracePane({
      activityLog: [
        {
          type: "compact",
          originalType: "user-input",
          id: "summary",
          title: "User",
          detail: "Retained summary…",
          ts: 1,
        },
      ],
      enabledCategories,
    });
    expect(
      screen.getByText("Retained compact summary of a captured operator message."),
    ).toBeInTheDocument();
    expect(screen.getByText("Summary retained")).toBeInTheDocument();
    expect(screen.getByText("Retained summary…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    view.unmount();
    renderAiTracePane({
      activityLog: [{ type: "user-input", text: "", ts: 2 }],
      enabledCategories,
    });
    expect(screen.getByText("(Empty captured operator message)")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Operator messages 1" })).toBeChecked();
  });

  it("shows a static successful Read Result while retaining raw Input and browser controls", () => {
    const path = "/fixture/plan.md";
    const { container, props } = renderAiTracePane({
      activityLog: [
        { type: "text", delta: "Older assistant answer", ts: 0 },
        {
          type: "tool-use",
          id: "read",
          name: "read",
          input: { path, offset: 2, limit: 10 },
          ts: 1,
        },
        {
          type: "tool-result",
          toolUseId: "read",
          toolName: "read",
          filePath: path,
          content: "secret file body",
          isError: false,
          resultMeta: "1 line · 16 chars",
          ts: 2,
        },
      ],
    });
    const result = container.querySelector(".task-cockpit-tool-call-result")!;
    expect(result.querySelector(".pi-read-row")).not.toBeNull();
    expect(result.querySelector("details, summary, [aria-expanded], .pi-entry-body")).toBeNull();
    expect(result.textContent).not.toContain("secret file body");
    expect(result.querySelectorAll(".pi-tool-detail-path")).toHaveLength(1);
    expect(container.querySelector(".task-cockpit-tool-call-input-scroll")?.textContent).toContain(
      '"offset": 2',
    );
    expect(container.querySelector(".task-cockpit-tool-call-input-scroll")?.textContent).toContain(
      '"limit": 10',
    );
    fireEvent.click(screen.getByRole("button", { name: "Open read file" }));
    expect(openFile).toHaveBeenCalledWith({ path, source: "task-cockpit" });
    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(props.browseAiMessage).toHaveBeenCalledWith("older");
  });

  it.each(["bash", "custom_tool"])(
    "retains all 1005 %s output lines without the Session notice",
    (toolName) => {
      const content = Array.from({ length: 1005 }, (_, i) => `output ${i + 1}`).join("\n");
      const { container } = renderAiTracePane({
        activityLog: [
          { type: "tool-use", id: "full", name: toolName, input: {}, ts: 1 },
          { type: "tool-result", toolUseId: "full", toolName, content, isError: true, ts: 2 },
        ],
      });
      expect(
        container.querySelector(".task-cockpit-tool-call-result .pi-entry-pre")?.textContent,
      ).toBe(content);
      expect(container.querySelector(".pi-tool-output-omitted")).toBeNull();
    },
  );

  it.each(["completed", "error", "streaming", "compact", "hydrated", "pending"] as const)(
    "bounds %s Bash presentation without rewriting retained text",
    (path) => {
      const command = `printf '%s\\n' ${"long argument ".repeat(200)}\ncat <<'EOF'\n  ${"token".repeat(150)}\n    body\nEOF`;
      const content = `${"long output ".repeat(300)}\n${"path".repeat(150)}\n  final line`;
      const input: PiRpcActivityEntry = {
        type: "tool-use",
        id: "long",
        name: "bash",
        input: { command },
        ts: 1,
      };
      const result: PiRpcActivityEntry = {
        type: "tool-result",
        toolUseId: "long",
        toolName: "bash",
        content,
        isError: path === "error",
        ts: 2,
      };
      const activityLog: PiRpcActivityEntry[] =
        path === "streaming"
          ? [
              {
                type: "tool-call-streaming",
                id: "long",
                name: "bash",
                partialArgs: JSON.stringify({ command }),
                ts: 1,
              },
              {
                type: "tool-output-streaming",
                toolUseId: "long",
                toolName: "bash",
                content,
                ts: 2,
              },
            ]
          : path === "compact" || path === "hydrated"
            ? [
                {
                  type: "compact",
                  id: "tool-use:long",
                  toolUseId: "long",
                  toolName: "bash",
                  title: "Tool: bash",
                  detail: command,
                  originalType: "tool-use",
                  ts: 1,
                  hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber: 1 },
                  ...(path === "hydrated" ? { hydratedEntry: input } : {}),
                },
                {
                  type: "compact",
                  id: "tool-result:long",
                  toolUseId: "long",
                  toolName: "bash",
                  title: "Result: bash",
                  detail: content,
                  originalType: "tool-result",
                  ts: 2,
                  hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber: 2 },
                  ...(path === "hydrated" ? { hydratedEntry: result } : {}),
                },
              ]
            : path === "pending"
              ? [input]
              : [input, result];
      const { container, browser } = renderAiTracePane({ activityLog });
      const toolBrowser = container.querySelector(
        '.task-cockpit-ai-tool-call-browser[data-tool-name="bash"]',
      );
      expect(toolBrowser).toBeTruthy();
      expect(
        toolBrowser?.querySelector(".task-cockpit-tool-call-input-scroll pre")?.textContent,
      ).toBe(path === "compact" ? command : `$ ${command}`);
      const output = toolBrowser?.querySelector(".task-cockpit-tool-call-result-scroll pre");
      if (path === "pending") {
        expect(output).toBeNull();
        expect(toolBrowser?.textContent).toContain("Waiting for Pi RPC result…");
      } else {
        expect(output?.textContent).toBe(
          path === "compact" ? browser.toolCalls[0].resultPreview : content,
        );
      }
      if (path === "compact") {
        expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
        expect(screen.getAllByRole("status")[0]).toHaveTextContent("Loading original…");
      }
      const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");
      expect(css).toContain(
        `.task-cockpit-ai-tool-call-browser[data-tool-name="bash"] .task-cockpit-tool-call-input-scroll {\n  min-width: 0;\n}`,
      );
    },
  );

  it.each(["write", "edit"] as const)(
    "preserves long %s Input/Result in full, streaming and hydrated Debug previews",
    (name) => {
      const content = `  αβ\t${"long prose ".repeat(60)}\nhttps://example.test/${"token".repeat(150)}`;
      const input: PiRpcActivityEntry = {
        type: "tool-use",
        id: "file",
        name,
        ts: 1,
        input:
          name === "write"
            ? { path: "sample.ts", content }
            : { path: "sample.ts", oldText: "old", newText: content },
      };
      const result: PiRpcActivityEntry = {
        type: "tool-result",
        toolUseId: "file",
        toolName: name,
        ts: 2,
        filePath: "sample.ts",
        content: "operation complete",
        isError: false,
        diffPayload: { before: name === "write" ? "" : "old", after: content, source: "pi-rpc" },
      };
      for (const path of ["full", "streaming", "compact", "hydrated"] as const) {
        const activityLog: PiRpcActivityEntry[] =
          path === "streaming"
            ? [
                {
                  type: "tool-call-streaming",
                  id: "file",
                  name,
                  partialArgs: JSON.stringify(input.input),
                  ts: 1,
                },
              ]
            : path === "full"
              ? [input, result]
              : [input, result].map((entry, index) => ({
                  type: "compact",
                  id: `${entry.type}:file`,
                  toolUseId: "file",
                  toolName: name,
                  title: "Retained file operation",
                  detail: "Retained summary only",
                  originalType: entry.type,
                  ts: index + 1,
                  hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber: index + 1 },
                  ...(path === "hydrated" ? { hydratedEntry: entry } : {}),
                }));
        const view = renderAiTracePane({ activityLog });
        const browser = view.container.querySelector(".task-cockpit-ai-tool-call-browser")!;
        expect(browser.getAttribute("data-tool-name")).toBe(name);
        const selector =
          name === "write"
            ? ".pi-code-preview-pre"
            : ".pi-static-diff-line.new .pi-static-diff-text";
        const bodyText = (section: string) =>
          Array.from(
            browser.querySelectorAll(`${section} ${selector}`),
            (node) => node.textContent,
          ).join("\n");
        if (path === "compact") {
          expect(browser.querySelector(".pi-code-preview, .pi-static-diff")).toBeNull();
          expect(view.queryByRole("button", { name: "Expand original" })).toBeNull();
          expect(view.getAllByRole("status")[0]).toHaveTextContent("Loading original…");
        } else {
          expect(bodyText(".task-cockpit-tool-call-input-scroll")).toBe(content);
          if (path !== "streaming")
            expect(bodyText(".task-cockpit-tool-call-result-scroll")).toBe(content);
        }
        expect(view.getByRole("button", { name: "Show latest AI message" })).toBeTruthy();
        view.unmount();
      }
    },
  );

  it.each(["write", "edit", "read", "custom_tool"])(
    "does not opt %s into Bash width rules",
    (name) => {
      const { container } = renderAiTracePane({
        activityLog: [
          {
            type: "tool-use",
            id: "adjacent",
            name,
            input: { path: "file.ts", content: "long code" },
            ts: 1,
          },
        ],
      });
      expect(
        container
          .querySelector(".task-cockpit-ai-tool-call-browser")
          ?.getAttribute("data-tool-name"),
      ).toBe(name);
      expect(container.querySelector('[data-tool-name="bash"]')).toBeNull();
    },
  );

  it("renders AI Trace message controls and routes markdown links through the boundary callback", () => {
    const onOpenMarkdownLink = vi.fn();
    const browseAiMessage = vi.fn();
    renderAiTracePane({
      activityLog: [
        { type: "text", delta: "Older assistant answer", ts: 1000 },
        { type: "text", delta: "Open [task](epics/E0007/README.md)", ts: 2000 },
      ],
      overrides: { onOpenMarkdownLink, browseAiMessage },
    });

    expect(screen.getByRole("heading", { name: "AI Trace" })).toBeTruthy();
    expect(screen.queryByLabelText("AI message counts")).toBeNull();
    expect(screen.getByText("Pinned to latest")).toBeTruthy();
    expect(screen.getByText("Message 1 of 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "task" }));
    expect(onOpenMarkdownLink).toHaveBeenCalledWith("epics/E0007/README.md");

    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(browseAiMessage).toHaveBeenCalledWith("older");
    expect(
      (screen.getByRole("button", { name: "Show latest AI message" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("keeps unknown file-reference samples inert in AI Trace", () => {
    const onOpenMarkdownLink = vi.fn();
    renderAiTracePane({
      activityLog: [{ type: "text", delta: "Files: tech-spec.md and unknown.md", ts: 2000 }],
      overrides: { onOpenMarkdownLink },
    });

    expect(screen.queryByRole("button", { name: "tech-spec.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "unknown.md" })).toBeNull();
    expect(onOpenMarkdownLink).not.toHaveBeenCalled();
  });

  it("opens known task artifacts through the AI Trace link boundary", () => {
    const onOpenMarkdownLink = vi.fn();
    renderAiTracePane({
      activityLog: [{ type: "text", delta: "Files: tech-spec.md and unknown.md", ts: 2000 }],
      overrides: {
        onOpenMarkdownLink,
        resolveFileReference: createPiMarkdownFileReferenceResolver([
          "/workspace/task/tech-spec.md",
        ]),
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "tech-spec.md" }));

    expect(onOpenMarkdownLink).toHaveBeenCalledWith("/workspace/task/tech-spec.md");
    expect(screen.queryByRole("button", { name: "unknown.md" })).toBeNull();
  });

  it("keeps tool-call result content in the expandable AI Trace body before scrolling", () => {
    renderAiTracePane({
      activityLog: [
        {
          type: "tool-use",
          id: "bash-1",
          name: "bash",
          input: { command: "printf 'large result'" },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "bash-1",
          toolName: "bash",
          content: Array.from({ length: 60 }, (_, index) => `result line ${index + 1}`).join("\n"),
          isError: false,
          resultMeta: "60 lines · 891 chars",
          ts: 1001,
        },
      ],
      enabledCategories: { assistant: false, thinking: false, tool: true, operator: false },
    });

    const card = document.querySelector(".task-cockpit-ai-message-card");
    const body = card?.querySelector(".task-cockpit-ai-message-body");
    const footer = card?.querySelector(".task-cockpit-ai-message-actions");
    const browser = body?.querySelector(".task-cockpit-ai-tool-call-browser");
    const sections = Array.from(browser?.children ?? []);
    const resultSection = browser?.querySelector(".task-cockpit-tool-call-result");
    const resultScroll = resultSection?.querySelector(".task-cockpit-tool-call-result-scroll");
    const resultDetails = resultScroll?.querySelector("details") as HTMLDetailsElement | null;

    expect(body?.nextElementSibling).toBe(footer);
    expect(sections).toHaveLength(2);
    expect(sections[0].textContent).toContain("Input");
    expect(sections[1]).toBe(resultSection);
    expect(resultScroll?.parentElement).toBe(resultSection);
    expect(resultDetails?.open).toBe(true);
    expect(resultScroll?.querySelector(".pi-entry-pre")?.textContent).toContain("result line 60");
  });

  it("renders bash tool input with Session command styling inside the 50% input boundary", () => {
    renderAiTracePane({
      activityLog: [
        {
          type: "tool-use",
          id: "bash-1",
          name: "bash",
          input: {
            command: Array.from(
              { length: 30 },
              (_, index) => `echo long command line ${index + 1}`,
            ).join("\n"),
          },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "bash-1",
          toolName: "bash",
          content: "ok",
          isError: false,
          ts: 1001,
        },
      ],
      enabledCategories: { assistant: false, thinking: false, tool: true, operator: false },
    });

    const toolBrowser = document.querySelector(".task-cockpit-ai-tool-call-browser");
    const inputSection = toolBrowser?.querySelector(
      ".task-cockpit-tool-call-section:not(.task-cockpit-tool-call-result)",
    );
    const bashCommand = inputSection?.querySelector("pre.pi-bash-command");
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");

    expect(bashCommand?.textContent).toContain("$ echo long command line 1");
    expect(css).toContain("max-height: 50%;");
    expect(css).not.toContain("max-height: min(36%, 18rem);");
    expect(css).not.toContain(".task-cockpit-tool-call-body pre {");
    expect(css).toContain(".task-cockpit-tool-call-body > .task-cockpit-tool-call-section > pre");
  });

  it("uses the same Result scroll boundary for file-backed result renderers", () => {
    renderAiTracePane({
      activityLog: [
        {
          type: "tool-use",
          id: "write-1",
          name: "write",
          input: { file_path: "tmp/large.txt", content: "large file content" },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "write-1",
          toolName: "write",
          content: "large file content",
          filePath: "tmp/large.txt",
          diffPayload: {
            before: "",
            after: Array.from({ length: 80 }, (_, index) => `file line ${index + 1}`).join("\n"),
          },
          isError: false,
          resultMeta: "80 lines · 1031 chars",
          ts: 1001,
        },
      ],
      enabledCategories: { assistant: false, thinking: false, tool: true, operator: false },
    });

    const resultScroll = screen.getByTestId("task-cockpit-tool-call-result-scroll");

    expect(resultScroll.closest(".task-cockpit-tool-call-result")).toBeTruthy();
    expect(resultScroll.querySelector('[data-testid="pi-code-preview"]')?.textContent).toContain(
      "file line 80",
    );
  });

  it("keeps AI Trace result-panel scroll ownership scoped to the selected tool call", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");

    expect(css).toContain(`.task-cockpit-ai-tool-call-browser {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-content: stretch;
  overflow: hidden;
}`);
    expect(css).toContain(`.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}`);
    expect(css).toContain(`.task-cockpit-ai-tool-call-browser
  > .task-cockpit-tool-call-section:not(.task-cockpit-tool-call-result) {
  flex: 0 0 auto;
  max-height: 50%;
  overflow: auto;
}`);
    expect(css).toContain(`.task-cockpit-ai-tool-call-browser
  > .task-cockpit-tool-call-result
  > .task-cockpit-tool-call-result-scroll {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
}`);
    expect(css)
      .toContain(`.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result .pi-entry-pre,
.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result .pi-code-preview,
.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result .pi-static-diff {
  min-height: 0;
  max-height: none;
}`);
    expect(css)
      .toContain(`.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result .pi-entry-pre {
  overflow: visible;
}`);
    expect(css).toContain(`.task-cockpit-tool-call-body > .task-cockpit-tool-call-section > pre,
.task-cockpit-tool-call-result-scroll > pre {
  max-height: 180px;`);
    expect(css).not.toContain(".task-cockpit-tool-call-body pre {");
    expect(css).not.toContain("max-height: min(36%, 18rem);");
  });

  it("keeps compact hydration action presentation inside the AI Trace boundary", () => {
    const onHydrateCompactEntry = vi.fn();
    renderAiTracePane({
      activityLog: [
        {
          type: "compact",
          id: "text:old",
          title: "Assistant",
          detail: "Compacted assistant summary",
          originalType: "text",
          ts: 1000,
          hydrateRef: { sessionPath: "/sessions/a.jsonl", lineNumber: 10 },
        },
      ],
      overrides: { onHydrateCompactEntry },
    });

    expect(screen.getByText("Summary retained")).toBeTruthy();
    expect(screen.getByText("Compacted assistant summary")).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading original…");
    expect(onHydrateCompactEntry).not.toHaveBeenCalled();
  });

  it("shows a failed original with an explicit keyboard-accessible retry", () => {
    const onHydrateCompactEntry = vi.fn();
    renderAiTracePane({
      activityLog: [
        {
          type: "compact",
          id: "text:failed",
          title: "Assistant",
          detail: "Compacted assistant summary",
          originalType: "text",
          ts: 1000,
          hydrateRef: { sessionPath: "/sessions/a.jsonl", lineNumber: 10 },
          hydrateStatus: "error",
          hydrateError: "read failed",
        },
      ],
      overrides: { onHydrateCompactEntry },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Original unavailable: read failed");
    expect(screen.getByText("Compacted assistant summary")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry original" }));
    expect(onHydrateCompactEntry).toHaveBeenCalledExactlyOnceWith("text:failed");
  });
});
