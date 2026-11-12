import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentDiffViewer } from "../features/editor/ui/AgentDiffViewer";
import { GitDiffViewer } from "../features/git/ui/GitDiffViewer";
import type { AgentDiffTab } from "../shared/editorTabs";
import { makeProjectFileTab } from "./factories/index";

// Real views/renderers/pagination; no Redux, Kanban, session or native setup.
describe("editor diff presentation contracts", () => {
  it("renders absent/loading/text/image/unavailable Git previews and preserves refresh identity", () => {
    const props = {
      selectedDiffPath: null as string | null,
      originalContent: null as string | null,
      modifiedContent: null as string | null,
      diffNotice: null,
      isLoadingDiff: false,
      isActive: true,
      preview: null,
    };
    const { rerender } = render(<GitDiffViewer {...props} />);
    expect(screen.getByText("Pick a changed file")).toBeInTheDocument();
    rerender(<GitDiffViewer {...props} isLoadingDiff />);
    expect(screen.getByText("Loading diff")).toBeInTheDocument();
    const text = {
      ...props,
      selectedDiffPath: "/ws/file.ts",
      originalContent: "",
      modifiedContent: "const next = 1;",
    };
    rerender(<GitDiffViewer {...text} />);
    const viewer = screen.getByTestId("git-read-only-diff-viewer");
    expect(viewer).toHaveTextContent("const next = 1;");
    expect(viewer).toHaveClass(
      "read-only-diff-viewer--unified",
      "read-only-diff-viewer--syntax-highlighted",
      "read-only-diff-viewer--git-wrap",
    );
    rerender(<GitDiffViewer {...text} isLoadingDiff diffNotice="Refreshing" />);
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(viewer);
    expect(screen.getByText("Refreshing")).toBeInTheDocument();
    rerender(
      <GitDiffViewer
        {...text}
        preview={{ kind: "image", source: "working-tree", mime: "image/png", data: "YWJj" }}
      />,
    );
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/png;base64,YWJj");
    expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
    rerender(
      <GitDiffViewer
        {...text}
        preview={{ kind: "fallback", reason: "missing", message: "Image missing" }}
      />,
    );
    expect(screen.getByText("Image missing")).toBeInTheDocument();
    rerender(<GitDiffViewer {...text} isActive={false} />);
    expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
  });

  it("keeps contiguous total, empty/stale selection and Pi-tool hunks distinct", () => {
    const tab: AgentDiffTab = {
      ...makeProjectFileTab(),
      kind: "agent-diff",
      agentDiffEdits: [
        { ts: 1, before: "first", after: "middle" },
        { ts: 2, before: "middle", after: "last" },
      ],
      agentDiffWindowStart: 0,
      agentDiffSelectedIndex: "total",
    };
    const onSelectEdit = vi.fn();
    const props = { tab, isActive: true, onSelectEdit, onShiftWindow: vi.fn() };
    const { rerender } = render(<AgentDiffViewer {...props} />);
    expect(screen.getByTestId("agent-read-only-diff-viewer")).not.toHaveClass(
      "read-only-diff-viewer--git-wrap",
    );
    expect(screen.getByTestId("agent-read-only-diff-viewer")).toHaveTextContent("first");
    expect(screen.getByTestId("agent-read-only-diff-viewer")).toHaveTextContent("last");
    fireEvent.click(screen.getByRole("button", { name: /^edit 1 ·/ }));
    expect(onSelectEdit).toHaveBeenCalledWith(0);
    const toolTab: AgentDiffTab = {
      ...tab,
      agentDiffEdits: [
        {
          ts: 3,
          before: "removed",
          after: "inserted",
          source: "pi-rpc-tool-result-diff",
          hunks: [
            {
              path: tab.path,
              beforeStartLine: 42,
              beforeEndLine: 42,
              afterStartLine: 42,
              afterEndLine: 42,
              oldText: "removed",
              newText: "inserted",
            },
          ],
        },
      ],
    };
    rerender(<AgentDiffViewer {...props} tab={toolTab} />);
    expect(screen.queryByRole("button", { name: "All edits" })).not.toBeInTheDocument();
    const tool = screen.getByTestId("pi-tool-diff-agent");
    expect(tool).toHaveTextContent("42");
    expect(tool).toHaveTextContent("inserted");
    rerender(<AgentDiffViewer {...props} tab={{ ...tab, agentDiffSelectedIndex: 99 }} />);
    expect(screen.getByTestId("agent-read-only-diff-viewer")).not.toHaveTextContent("last");
    rerender(<AgentDiffViewer {...props} tab={{ ...tab, agentDiffEdits: [] }} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<AgentDiffViewer {...props} isActive={false} />);
    expect(screen.queryByTestId("agent-read-only-diff-viewer")).not.toBeInTheDocument();
  });
});
