import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { EmptyState, TaskStatusBadge, TaskProgressBar, MarkdownContent } from "../sharedComponents";
import { readWorkspaceAssetDataUrl } from "../services/workspace";
import { makeTaskSummary, makeProjectFileTab } from "./factories/index";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

const readWorkspaceAssetDataUrlMock = vi.mocked(readWorkspaceAssetDataUrl);

beforeEach(() => {
  vi.clearAllMocks();
  readWorkspaceAssetDataUrlMock.mockResolvedValue("data:image/png;base64,abc");
});

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

describe("EmptyState", () => {
  it("renders title and body", () => {
    render(<EmptyState title="Nothing here" body="Try opening a file first." />);
    expect(screen.getByText("Nothing here")).toBeDefined();
    expect(screen.getByText("Try opening a file first.")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// TaskStatusBadge
// ---------------------------------------------------------------------------

describe("TaskStatusBadge", () => {
  it("renders compact status for an in-progress task (🟡 → Active)", () => {
    const task = makeTaskSummary({ statusText: "🟡 In progress" });
    render(<TaskStatusBadge task={task} />);
    const badge = screen.getByText("Active");
    expect(badge).toBeDefined();
    expect(badge.className).toContain("task-status-badge");
  });

  it("renders compact status for a done task (✅ → Done)", () => {
    const task = makeTaskSummary({ statusText: "✅ Done" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("renders compact status for a proposed task (🔵 → Proposed)", () => {
    const task = makeTaskSummary({ statusText: "🔵 Proposed" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Proposed")).toBeDefined();
  });

  it("renders compact status for a cancelled task (❌ → Cancelled)", () => {
    const task = makeTaskSummary({ statusText: "❌ Cancelled" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Cancelled")).toBeDefined();
  });

  it("renders compact status for a blocked task (🔴 → Todo)", () => {
    const task = makeTaskSummary({ statusText: "🔴 Blocked" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Todo")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// TaskProgressBar
// ---------------------------------------------------------------------------

describe("TaskProgressBar", () => {
  it("renders progress from TaskSummary", () => {
    const task = makeTaskSummary({ progressPercent: 75, progressText: "75%" });
    const { container } = render(<TaskProgressBar task={task} />);
    const bar = container.querySelector(".task-progress");
    expect(bar).toBeDefined();
    expect(bar!.getAttribute("aria-label")).toBe("75%");
    const fill = container.querySelector(".task-progress-fill");
    expect(fill).toBeDefined();
    expect((fill as HTMLElement).style.width).toBe("75%");
  });

  it("uses explicit percent override", () => {
    const task = makeTaskSummary({ progressPercent: 50 });
    const { container } = render(<TaskProgressBar task={task} percent={90} progressText="90%" />);
    const fill = container.querySelector(".task-progress-fill");
    expect((fill as HTMLElement).style.width).toBe("90%");
  });

  it("defaults to 0% for null percent", () => {
    const task = makeTaskSummary({ progressPercent: null, progressText: null });
    const { container } = render(<TaskProgressBar task={task} />);
    const fill = container.querySelector(".task-progress-fill");
    expect((fill as HTMLElement).style.width).toBe("0%");
  });

  it("renders without a task using explicit props", () => {
    const { container } = render(<TaskProgressBar percent={42} progressText="42%" />);
    const bar = container.querySelector(".task-progress");
    expect(bar!.getAttribute("aria-label")).toBe("42%");
  });
});

// ---------------------------------------------------------------------------
// MarkdownContent
// ---------------------------------------------------------------------------

describe("MarkdownContent", () => {
  it("renders markdown content to HTML", () => {
    const tab = makeProjectFileTab({ content: "# Hello\n\nWorld" });
    const onOpenMarkdownLink = vi.fn();
    const { container } = render(
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />,
    );
    // react-markdown renders an h1 for "# Hello"
    expect(container.querySelector("h1")?.textContent).toBe("Hello");
    expect(container.querySelector("p")?.textContent).toBe("World");
  });

  it("renders links as buttons that call onOpenMarkdownLink", () => {
    const tab = makeProjectFileTab({ content: "[click me](https://example.com)" });
    const onOpenMarkdownLink = vi.fn();
    render(
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />,
    );
    const link = screen.getByText("click me");
    expect(link.tagName).toBe("BUTTON");
    link.click();
    expect(onOpenMarkdownLink).toHaveBeenCalledWith("https://example.com");
  });

  it("loads workspace-relative markdown images through workspace assets", async () => {
    const tab = makeProjectFileTab({ path: "/ws/docs/readme.md" });
    render(
      <MarkdownContent
        tab={tab}
        content="![Diagram](images/diagram.png)"
        onOpenMarkdownLink={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(readWorkspaceAssetDataUrlMock).toHaveBeenCalledWith("/ws/docs/images/diagram.png"),
    );
    const image = await screen.findByAltText("Diagram");
    expect(image.tagName).toBe("IMG");
    expect(image.getAttribute("src")).toBe("data:image/png;base64,abc");
  });

  it("renders external markdown images directly without workspace reads", () => {
    const tab = makeProjectFileTab({ path: "/ws/docs/readme.md" });
    render(
      <MarkdownContent
        tab={tab}
        content="![Logo](https://example.com/logo.png)"
        onOpenMarkdownLink={vi.fn()}
      />,
    );

    const image = screen.getByAltText("Logo");
    expect(image.tagName).toBe("IMG");
    expect(image.getAttribute("src")).toBe("https://example.com/logo.png");
    expect(readWorkspaceAssetDataUrlMock).not.toHaveBeenCalled();
  });

  it("falls back to alt text when a workspace image cannot be read", async () => {
    readWorkspaceAssetDataUrlMock.mockRejectedValueOnce(new Error("missing asset"));
    const tab = makeProjectFileTab({ path: "/ws/docs/readme.md" });
    render(
      <MarkdownContent
        tab={tab}
        content="![Missing diagram](images/missing.png)"
        onOpenMarkdownLink={vi.fn()}
      />,
    );

    await waitFor(() => expect(readWorkspaceAssetDataUrlMock).toHaveBeenCalled());
    expect(screen.getByText("Missing diagram")).toBeDefined();
    expect(screen.queryByAltText("Missing diagram")).toBeNull();
  });

  it("ignores late workspace image resolutions after unmount", async () => {
    let resolveAsset: (value: string) => void = () => {};
    readWorkspaceAssetDataUrlMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAsset = resolve;
      }),
    );
    const tab = makeProjectFileTab({ path: "/ws/docs/readme.md" });
    const { unmount } = render(
      <MarkdownContent
        tab={tab}
        content="![Late image](images/late.png)"
        onOpenMarkdownLink={vi.fn()}
      />,
    );

    unmount();
    await act(async () => {
      resolveAsset("data:image/png;base64,late");
    });

    expect(readWorkspaceAssetDataUrlMock).toHaveBeenCalledWith("/ws/docs/images/late.png");
  });
});
