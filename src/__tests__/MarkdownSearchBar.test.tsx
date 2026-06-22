import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownSearchBar } from "../components/MarkdownSearchBar";
import { installScrollIntoViewMock } from "./test-utils";

const { mockMark, mockUnmark } = vi.hoisted(() => ({
  mockMark: vi.fn(),
  mockUnmark: vi.fn(),
}));

vi.mock("mark.js", () => ({
  default: class MarkMock {
    private context: HTMLElement;

    constructor(context: HTMLElement) {
      this.context = context;
    }

    unmark() {
      mockUnmark();
      this.context.querySelectorAll("mark").forEach((mark) => {
        mark.replaceWith(document.createTextNode(mark.textContent ?? ""));
      });
    }

    mark(query: string, options: { done?: (count: number) => void }) {
      mockMark(query, options);
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "gi");
      let count = 0;
      this.context.innerHTML =
        this.context.textContent?.replace(regex, (match) => {
          count += 1;
          return `<mark>${match}</mark>`;
        }) ?? "";
      options.done?.(count);
    }
  },
}));

function renderSearch(content = "Alpha beta alpha") {
  const containerRef = createRef<HTMLDivElement>();
  const rendered = render(
    <div>
      <div ref={containerRef} data-testid="markdown-content">
        {content}
      </div>
      <MarkdownSearchBar containerRef={containerRef} />
    </div>,
  );
  return { ...rendered, container: screen.getByTestId("markdown-content") };
}

describe("MarkdownSearchBar", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    installScrollIntoViewMock(Element.prototype);
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("opens from Cmd+F, focuses the input, and finds deterministic matches", async () => {
    const { container } = renderSearch("Alpha beta alpha");

    fireEvent.keyDown(window, { key: "f", metaKey: true });
    await act(async () => {
      vi.runOnlyPendingTimers();
    });

    const input = screen.getByPlaceholderText("Search in preview…");
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: "alpha" } });
    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    expect(mockMark).toHaveBeenCalledWith("alpha", expect.any(Object));
    expect(screen.getByText("1 of 2")).toBeDefined();
    expect(container.querySelectorAll("mark").length).toBe(2);
    expect(container.querySelector("mark")?.classList.contains("search-active")).toBe(true);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("navigates matches with buttons and Enter/Shift+Enter", async () => {
    renderSearch("alpha beta alpha gamma alpha");
    fireEvent(window, new Event("md-preview-search-open"));
    await act(async () => {
      vi.runOnlyPendingTimers();
    });

    const input = screen.getByPlaceholderText("Search in preview…");
    fireEvent.change(input, { target: { value: "alpha" } });
    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    fireEvent.click(screen.getByTitle("Next match (Enter)"));
    expect(screen.getByText("2 of 3")).toBeDefined();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("3 of 3")).toBeDefined();

    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByText("2 of 3")).toBeDefined();

    fireEvent.click(screen.getByTitle("Previous match (Shift+Enter)"));
    expect(screen.getByText("1 of 3")).toBeDefined();
  });

  it("shows empty-query and no-match states while keeping navigation disabled", async () => {
    renderSearch("alpha beta");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await act(async () => {
      vi.runOnlyPendingTimers();
    });

    expect(screen.getByTitle("Next match (Enter)")).toBeDisabled();
    expect(screen.getByTitle("Match counter").textContent).toBe("");

    fireEvent.change(screen.getByPlaceholderText("Search in preview…"), {
      target: { value: "missing" },
    });
    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    expect(screen.getByText("0 of 0")).toBeDefined();
    expect(screen.getByTitle("Next match (Enter)")).toBeDisabled();
  });

  it("dismisses with Escape or close button and clears marks", async () => {
    renderSearch("alpha beta alpha");
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    await act(async () => {
      vi.runOnlyPendingTimers();
    });

    const input = screen.getByPlaceholderText("Search in preview…");
    fireEvent.change(input, { target: { value: "alpha" } });
    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByPlaceholderText("Search in preview…")).toBeNull();
    expect(mockUnmark).toHaveBeenCalled();

    fireEvent(window, new Event("md-preview-search-open"));
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
    fireEvent.click(screen.getByTitle("Close search (Escape)"));
    expect(screen.queryByPlaceholderText("Search in preview…")).toBeNull();
  });

  it("cleans pending timers and marks on unmount", async () => {
    const { unmount } = renderSearch("alpha beta alpha");
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
    fireEvent.change(screen.getByPlaceholderText("Search in preview…"), {
      target: { value: "alpha" },
    });

    unmount();

    expect(mockUnmark).toHaveBeenCalled();
  });
});
