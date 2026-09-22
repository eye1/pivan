import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CockpitAiTracePane } from "../features/cockpit/ui/CockpitAiTracePane";
import { createPiMarkdownFileReferenceResolver } from "../features/session-interaction/domain/piMarkdown";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import type { AiActivityCategory } from "../features/cockpit/domain/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../shared/piActivity";

function renderAiTracePane({
  activityLog,
  selectedIndex = 0,
  enabledCategories = { assistant: true, thinking: true, tool: true },
  overrides = {},
}: {
  activityLog: PiRpcActivityEntry[];
  selectedIndex?: number;
  enabledCategories?: Record<AiActivityCategory, boolean>;
  overrides?: Partial<ComponentProps<typeof CockpitAiTracePane>>;
}) {
  const browser = deriveAiActivityBrowser(activityLog);
  const browsable = browser.items.filter((item) => enabledCategories[item.category]);
  const selected = browsable[selectedIndex] ?? null;
  const props: ComponentProps<typeof CockpitAiTracePane> = {
    aiActivityBrowser: browser,
    aiActivityEnabledCategories: enabledCategories,
    setAiActivityCategoryEnabled: vi.fn(),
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

  return { ...render(<CockpitAiTracePane {...props} />), props, browser, browsable };
}

describe("CockpitAiTracePane", () => {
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
    expect(screen.getByLabelText("AI message counts").textContent).toContain("Assistant 2");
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
      enabledCategories: { assistant: false, thinking: false, tool: true },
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
      enabledCategories: { assistant: false, thinking: false, tool: true },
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
      enabledCategories: { assistant: false, thinking: false, tool: true },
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

    fireEvent.click(screen.getByRole("button", { name: "Expand original" }));
    expect(onHydrateCompactEntry).toHaveBeenCalledWith("text:old");
  });
});
