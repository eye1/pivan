import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CockpitAiTracePane } from "../components/CockpitAiTracePane";
import { deriveAiActivityBrowser } from "../lib/aiActivityBrowser";
import type { AiActivityCategory } from "../lib/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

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
    const resultDetails = resultSection?.querySelector("details") as HTMLDetailsElement | null;

    expect(body?.nextElementSibling).toBe(footer);
    expect(sections).toHaveLength(2);
    expect(sections[0].textContent).toContain("Input");
    expect(sections[1]).toBe(resultSection);
    expect(resultDetails?.open).toBe(true);
    expect(resultSection?.querySelector(".pi-entry-pre")?.textContent).toContain("result line 60");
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
  max-height: min(36%, 18rem);
  overflow: auto;
}`);
    expect(css)
      .toContain(`.task-cockpit-ai-tool-call-browser > .task-cockpit-tool-call-result .pi-entry-pre {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}`);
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
