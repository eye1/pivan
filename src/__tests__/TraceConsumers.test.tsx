import { describe, it, expect, vi } from "vitest";
import { render, within } from "@testing-library/react";
import { TaskCockpitTraceTab } from "../features/cockpit/ui/TaskCockpitArtifactPanes";
import { MarkdownPreviewPane } from "../features/editor/ui/MarkdownPreviewPane";
import { TracePreviewPane } from "../shared/ui/StructuredTracePane";
import { parseTraceDocument } from "../shared/documents/trace-parser";
import { makeTaskArtifactTab, makeTaskSummary } from "./factories/index";
import { mixedTraceContent, traceBodyMarkers } from "./factories/trace";

// Only native asset IO is stubbed; path routing, parser, renderer and markdown are real.
vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(async () => "data:image/png;base64,abc"),
}));

const consumers = {
  cockpit: (content: string) => (
    <TaskCockpitTraceTab
      task={makeTaskSummary()}
      tab={makeTaskArtifactTab({ path: "/ws/epics/E0005/T1156/trace.md", content })}
      content={content}
      onOpenMarkdownLink={vi.fn()}
    />
  ),
  editor: (content: string) => (
    <MarkdownPreviewPane
      tab={makeTaskArtifactTab({ path: "/ws/epics/E0005/T1156/trace.md", content })}
      onOpenMarkdownLink={vi.fn()}
    />
  ),
  shared: (content: string) => (
    <TracePreviewPane
      tab={makeTaskArtifactTab()}
      document={parseTraceDocument(content)}
      onOpenMarkdownLink={vi.fn()}
    />
  ),
};

for (const [name, consumer] of Object.entries(consumers)) {
  const showsLabels = name !== "cockpit";
  describe(`${name} real trace presentation`, () => {
    it("renders five independent cards with a single latest marker and no note-less title", () => {
      const { container } = render(consumer(mixedTraceContent));
      const cards = Array.from(container.querySelectorAll<HTMLElement>(".trace-entry-card"));
      expect(cards).toHaveLength(5);
      expect(container.querySelector(".task-cockpit-entry-preview") !== null).toBe(
        name === "cockpit",
      );
      expect(within(container).getByText("Trace pre-entry context.")).toBeDefined();
      expect(container.querySelector(".checklist-markdown-panel")).not.toBeNull();
      expect(within(container).queryAllByText("Latest entry")).toHaveLength(showsLabels ? 1 : 0);
      expect(within(container).getByText("Newest first")).toBeDefined();
      expect(within(container).getByText("5")).toBeDefined();
      cards.forEach((card, index) => {
        const marker = traceBodyMarkers[4 - index];
        expect(card.textContent).toContain(marker);
        traceBodyMarkers
          .filter((other) => other !== marker)
          .forEach((other) => {
            expect(card.textContent).not.toContain(other);
          });
        expect(card.querySelector("h3")).toBeNull();
        if (showsLabels) {
          expect(card.querySelector(".trace-entry-eyebrow")?.textContent).toBe(
            index === 0 ? "Latest entry" : "Trace entry",
          );
        } else {
          expect(card.querySelector(".trace-entry-eyebrow")).toBeNull();
        }
      });
      expect(cards[0].querySelector(".trace-entry-timestamp")?.textContent).toBe(
        "2026-10-05 14:48",
      );
      expect(cards[0].querySelector(".trace-entry-title")).toBeNull();
      expect(cards[1].querySelector(".trace-entry-title")).toBeNull();
      expect(cards[2].querySelector(".trace-entry-title")?.textContent).toBe("Task source setup");
      expect(cards[3].querySelector(".trace-entry-title")).toBeNull();
      expect(cards[4].querySelector(".trace-entry-title")?.textContent).toBe("Dispatcher");
    });

    it("renders all-note-less entries without duplicating timestamps", () => {
      const { container } = render(consumer("### 2026-10-05\n- first\n### 2026-10-06\n- second"));
      expect(container.querySelectorAll(".trace-entry-card")).toHaveLength(2);
      expect(container.querySelectorAll(".trace-entry-title")).toHaveLength(0);
      expect(within(container).getAllByText("2026-10-06")).toHaveLength(1);
    });

    it("preserves named-only markdown and link handling", () => {
      const { container } = render(
        consumer("### 2026-10-05 14:42 — Named entry\n- [plan](plan.md)\n#### Details\nBody"),
      );
      expect(container.querySelectorAll(".trace-entry-card")).toHaveLength(1);
      expect(within(container).getByText("Named entry")).toBeDefined();
      expect(within(container).getByRole("button", { name: "plan" })).toBeDefined();
      expect(within(container).getByRole("heading", { name: "Details" })).toBeDefined();
    });

    if (name !== "shared") {
      it("falls back to ordinary markdown without valid entries", () => {
        const { container } = render(consumer("# Plain trace\n\nFallback body"));
        expect(container.querySelector(".trace-structured-preview")).toBeNull();
        expect(container.querySelector(".task-cockpit-entry-preview") !== null).toBe(
          name === "cockpit",
        );
        expect(within(container).getByRole("heading", { name: "Plain trace" })).toBeDefined();
        expect(within(container).getByText("Fallback body")).toBeDefined();
      });
    }
  });
}
