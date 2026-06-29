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
