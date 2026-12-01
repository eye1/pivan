import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { installClipboardMock } from "./test-utils";
import { DiffRepoGroup } from "../features/git/ui/DiffRepoGroup";
import type { GitRepoStatus } from "../shared/git";
import type { FileContextMenuHandlers } from "../features/workspace/ui/FileContextMenu";

const { mockResolveGitHubUrl } = vi.hoisted(() => ({
  mockResolveGitHubUrl: vi.fn(),
}));

vi.mock("../features/git/hooks/useCommitAndPushAction", () => ({
  useCommitAndPushAction: (onCommitAndPush: () => Promise<string>) => ({
    isCommittingAll: false,
    commitNotice: null,
    handleCommitAndPushAll: onCommitAndPush,
  }),
}));

vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: mockResolveGitHubUrl }),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

const repoStatus: GitRepoStatus = {
  repoRoot: "/ws/repos/ai-mvps",
  displayName: "ai-mvps",
  rootKind: "canonical-clone",
  rootKindLabel: "Canonical clone",
  repoName: "ai-mvps",
  worktreeName: null,
  branch: "main",
  upstream: "origin/main",
  aheadBy: 1,
  behindBy: 0,
  files: [
    {
      path: "/ws/repos/ai-mvps/README.md",
      repoRelativePath: "ai-mvps/README.md",
      status: "M",
    },
    {
      path: "/ws/repos/ai-mvps/new.txt",
      repoRelativePath: "ai-mvps/new.txt",
      status: "??",
    },
  ],
};

describe("DiffRepoGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installClipboardMock();
    mockResolveGitHubUrl.mockResolvedValue("https://github.test/repo/blob/main/README.md");
  });
  it("sorts Changed and New files sections separately by displayed filename", () => {
    const file = (repoRelativePath: string, status: string) => ({
      path: `/ws/repos/ai-mvps/${repoRelativePath}`,
      repoRelativePath,
      status,
    });
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={{
          ...repoStatus,
          files: [
            file("src/piAuth.ts", "M"),
            file("eslint.config.mjs", "M"),
            file("file10.md", "??"),
            file("about.ts", "M"),
            file("docs/File2.md", "??"),
            file("Button.tsx", "??"),
          ],
        }}
        selectedDiffPath={null}
        isExpanded
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );
    const names = (heading: string) =>
      within(screen.getByText(heading).parentElement!)
        .getAllByRole("button")
        .map((button) => button.textContent ?? "");
    const changed = names("Changed");
    const added = names("New files");
    expect(changed.findIndex((t) => t.includes("about.ts"))).toBeLessThan(
      changed.findIndex((t) => t.includes("eslint.config.mjs")),
    );
    expect(changed.findIndex((t) => t.includes("eslint.config.mjs"))).toBeLessThan(
      changed.findIndex((t) => t.includes("piAuth.ts")),
    );
    expect(added.findIndex((t) => t.includes("Button.tsx"))).toBeLessThan(
      added.findIndex((t) => t.includes("File2.md")),
    );
    expect(added.findIndex((t) => t.includes("File2.md"))).toBeLessThan(
      added.findIndex((t) => t.includes("file10.md")),
    );
    expect(changed.some((t) => t.includes("file10.md"))).toBe(false);
  });

  it("renders collapsed when controlled as collapsed and notifies on toggle click", () => {
    const onToggleExpanded = vi.fn();
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath={null}
        isExpanded={false}
        showCommitAction={false}
        onToggleExpanded={onToggleExpanded}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.queryByText("Changed")).toBeNull();
    fireEvent.click(screen.getByTitle("Expand ai-mvps"));
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
  });

  it("renders expanded content when controlled as expanded", () => {
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath="/ws/repos/ai-mvps/README.md"
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("Changed")).toBeDefined();
    expect(screen.getByText("README.md")).toBeDefined();
    expect(screen.getByText("new.txt")).toBeDefined();
    expect(screen.getByText("Canonical clone")).toBeDefined();
    expect(screen.getByText("tracks origin/main ↑1")).toBeDefined();
    expect(screen.queryByText("main")).toBeDefined();
  });

  it("hides commit action when repo is CLI-managed", () => {
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.queryByText("Commit & Push")).toBeNull();
    expect(screen.queryByText("⬆")).toBeNull();
  });

  it("renders feature worktree classification", () => {
    render(
      <DiffRepoGroup
        label="repohub-gui / t0152"
        repoStatus={{
          ...repoStatus,
          repoRoot: "/ws/repos/_worktrees/repohub-gui/t0152",
          displayName: "repohub-gui / t0152",
          rootKind: "feature-worktree",
          rootKindLabel: "Feature worktree",
          repoName: "repohub-gui",
          worktreeName: "t0152",
        }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("Feature worktree")).toBeDefined();
    expect(screen.queryByText("⬆")).toBeNull();
  });

  it("shows commit action when repo allows it", () => {
    render(
      <DiffRepoGroup
        label="pivan-workspace (harness)"
        repoStatus={{ ...repoStatus, repoRoot: "/ws" }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={true}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("⬆")).toBeDefined();
  });

  it("opens selected-file commit modal and validates message before confirming", () => {
    render(
      <DiffRepoGroup
        label="pivan-workspace (harness)"
        repoStatus={{ ...repoStatus, repoRoot: "/ws" }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={true}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
        onCommitSelected={vi.fn().mockResolvedValue("selected ok")}
      />,
    );

    fireEvent.click(screen.getByLabelText("Commit selected files in pivan-workspace (harness)"));

    expect(screen.getByRole("dialog", { name: "Commit selected harness files" })).toBeDefined();
    expect(screen.getByDisplayValue("wip: commit selected harness files")).toBeDefined();
    expect(screen.getByLabelText(/ai-mvps\/README.md/)).toBeChecked();

    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "   " } });
    expect(screen.getByText("Commit selected")).toBeDisabled();
  });

  it("commits only selected modal paths with edited message", async () => {
    const onCommitSelected = vi.fn().mockResolvedValue("selected ok");
    render(
      <DiffRepoGroup
        label="pivan-workspace (harness)"
        repoStatus={{ ...repoStatus, repoRoot: "/ws" }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={true}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
        onCommitSelected={onCommitSelected}
      />,
    );

    fireEvent.click(screen.getByLabelText("Commit selected files in pivan-workspace (harness)"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(screen.getByLabelText(/ai-mvps\/README.md/));
    expect(onCommitSelected).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Commit message"), {
      target: { value: "  wip: selected files  " },
    });
    fireEvent.click(screen.getByText("Commit selected"));

    await screen.findByText("selected ok");
    expect(onCommitSelected).toHaveBeenCalledWith(
      ["/ws/repos/ai-mvps/README.md"],
      "wip: selected files",
    );
  });

  function renderSelectedDialog(
    status = repoStatus,
    onCommitSelected = vi.fn().mockResolvedValue("selected ok"),
  ) {
    const props = {
      label: "harness",
      repoStatus: status,
      selectedDiffPath: null,
      isExpanded: true,
      showCommitAction: true,
      onToggleExpanded: vi.fn(),
      onOpenDiff: vi.fn(),
      onCommitAndPush: vi.fn().mockResolvedValue("ok"),
      onCommitSelected,
    };
    const view = render(<DiffRepoGroup {...props} />);
    fireEvent.click(screen.getByLabelText("Commit selected files in harness"));
    return { ...view, props };
  }

  it("derives checked, mixed and none states and preserves the message through bulk selection", () => {
    const { props } = renderSelectedDialog();
    const master = screen.getByRole<HTMLInputElement>("checkbox", { name: "Select all" });
    const first = screen.getByLabelText(/ai-mvps\/README.md/);
    const second = screen.getByLabelText(/ai-mvps\/new.txt/);
    expect(master).toBeChecked();
    expect(master.indeterminate).toBe(false);
    expect(master).toHaveAttribute("aria-checked", "true");
    expect(first).toBeChecked();
    expect(second).toBeChecked();
    expect(master.closest(".selected-commit-file-list")).toBeNull();
    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "keep me" } });

    fireEvent.click(first);
    expect(master).not.toBeChecked();
    expect(master.indeterminate).toBe(true);
    expect(master).toHaveAttribute("aria-checked", "mixed");
    fireEvent.click(master);
    expect(first).toBeChecked();
    expect(second).toBeChecked();
    expect(master.indeterminate).toBe(false);
    fireEvent.click(master);
    expect(screen.getByText("0 selected")).toBeDefined();
    expect(screen.getByText("Commit selected")).toBeDisabled();
    expect(master).toHaveAttribute("aria-checked", "false");
    expect(first).not.toBeChecked();
    expect(second).not.toBeChecked();
    fireEvent.click(first);
    expect(master.indeterminate).toBe(true);
    fireEvent.click(second);
    expect(master).toBeChecked();
    expect(master.indeterminate).toBe(false);
    fireEvent.click(first);
    fireEvent.click(second);
    expect(master.indeterminate).toBe(false);
    fireEvent.click(master);
    expect(screen.getByText("2 selected")).toBeDefined();
    expect(screen.getByLabelText("Commit message")).toHaveValue("keep me");
    expect(props.onCommitSelected).not.toHaveBeenCalled();
    expect(props.onCommitAndPush).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: " " } });
    fireEvent.click(master);
    fireEvent.click(master);
    expect(screen.getByText("Commit selected")).toBeDisabled();
  });

  it("resets selection and message on cancel/reopen", () => {
    renderSelectedDialog();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "edited" } });
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByLabelText("Commit selected files in harness"));
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeChecked();
    expect(screen.getByText("2 selected")).toBeDefined();
    expect(screen.getByLabelText("Commit message")).toHaveValue(
      "wip: commit selected harness files",
    );
  });

  it("disables selection while pending, retains failure selection and clears error on bulk action", async () => {
    let rejectCommit!: (reason: Error) => void;
    const onCommitSelected = vi.fn(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectCommit = reject;
        }),
    );
    renderSelectedDialog(repoStatus, onCommitSelected);
    fireEvent.click(screen.getByLabelText(/ai-mvps\/new.txt/));
    fireEvent.click(screen.getByText("Commit selected"));
    for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).toBeDisabled();
    expect(screen.getByLabelText("Commit message")).toBeDisabled();
    expect(screen.getByText("Cancel")).toBeDisabled();
    expect(screen.getByText("Committing…")).toBeDisabled();
    await act(async () => rejectCommit(new Error("commit failed")));
    expect(screen.getByText(/commit failed/)).toBeDefined();
    expect(screen.getByLabelText(/ai-mvps\/README.md/)).toBeChecked();
    expect(screen.getByLabelText(/ai-mvps\/new.txt/)).not.toBeChecked();
    const master = screen.getByRole<HTMLInputElement>("checkbox", { name: "Select all" });
    expect(master.indeterminate).toBe(true);
    expect(master).not.toBeDisabled();
    fireEvent.click(master);
    expect(screen.queryByText(/commit failed/)).toBeNull();
    expect(onCommitSelected).toHaveBeenCalledTimes(1);
  });

  it("handles single-file and empty-after-open lists without stale selection enabling commit", () => {
    const { rerender, props } = renderSelectedDialog({
      ...repoStatus,
      files: [repoStatus.files[0]],
    });
    const master = screen.getByRole<HTMLInputElement>("checkbox", { name: "Select all" });
    fireEvent.click(master);
    expect(master).not.toBeChecked();
    expect(master.indeterminate).toBe(false);
    fireEvent.click(master);
    expect(master).toBeChecked();
    rerender(<DiffRepoGroup {...props} repoStatus={{ ...repoStatus, files: [] }} />);
    expect(master).toBeDisabled();
    expect(master).not.toBeChecked();
    expect(master.indeterminate).toBe(false);
    expect(screen.getByText("0 selected")).toBeDefined();
    expect(screen.getByText("Commit selected")).toBeDisabled();
  });

  it("selects all displayed mixed-status paths, including beyond the viewport, but not newly arriving paths", async () => {
    const files = Array.from({ length: 40 }, (_, index) => ({
      path: `/ws/file-${index}.md`,
      repoRelativePath: `file-${index}.md`,
      status: ["M", "??", "D", "R"][index % 4],
    }));
    const { rerender, props } = renderSelectedDialog({ ...repoStatus, files: files.slice(0, 39) });
    rerender(<DiffRepoGroup {...props} repoStatus={{ ...repoStatus, files }} />);
    expect(screen.getByText("39 selected")).toBeDefined();
    expect(screen.getByLabelText(/file-39.md/)).not.toBeChecked();
    const master = screen.getByRole<HTMLInputElement>("checkbox", { name: "Select all" });
    expect(master.indeterminate).toBe(true);
    fireEvent.click(master);
    expect(screen.getByText("40 selected")).toBeDefined();
    expect(screen.getByLabelText(/file-39.md/)).toBeChecked();
    fireEvent.click(screen.getByText("Commit selected"));
    await screen.findByText("selected ok");
    expect(props.onCommitSelected).toHaveBeenCalledWith(
      files.map((file) => file.path),
      "wip: commit selected harness files",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens file context actions from a diff row right-click without changing primary click behavior", () => {
    const onOpenDiff = vi.fn();
    const onDeleteEntry = vi.fn();
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={onOpenDiff}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
        fileContextMenuHandlers={{
          rootPath: "/ws",
          onOpenWithSystemApp: vi.fn(async () => undefined),
          onCreateDirectory: vi.fn(),
          onCreateMarkdownFile: vi.fn(),
          onCreateTextFile: vi.fn(),
          onDeleteEntry,
        }}
      />,
    );

    fireEvent.click(screen.getByText("README.md"));
    expect(onOpenDiff).toHaveBeenCalledWith(repoStatus.files[0]);

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 30, clientY: 42 });

    expect(mockResolveGitHubUrl).toHaveBeenCalledWith("/ws/repos/ai-mvps/README.md");
    expect(screen.getByText("Open with System App")).toBeDefined();
    expect(screen.getByText("Delete file")).toBeDefined();

    fireEvent.click(screen.getByText("Delete file"));
    expect(onDeleteEntry).toHaveBeenCalledWith(
      "/ws/repos/ai-mvps",
      "/ws/repos/ai-mvps/README.md",
      "file",
    );
  });

  function renderFileMenu(name: string, status: string, internalOpen = true) {
    const path = `/ws/repos/ai-mvps/${name}`;
    const handlers: FileContextMenuHandlers = {
      rootPath: "/ws",
      onOpenInPivan: internalOpen ? vi.fn(async () => undefined) : undefined,
      onOpenWithSystemApp: vi.fn(async () => undefined),
      onCreateDirectory: vi.fn(),
      onCreateMarkdownFile: vi.fn(),
      onCreateTextFile: vi.fn(),
      onDeleteEntry: vi.fn(),
    };
    const onOpenDiff = vi.fn();
    const onRevealFile = vi.fn();
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={{ ...repoStatus, files: [{ path, repoRelativePath: name, status }] }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={onOpenDiff}
        onRevealFile={onRevealFile}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
        fileContextMenuHandlers={handlers}
      />,
    );
    fireEvent.contextMenu(screen.getByText(name), { clientX: 30, clientY: 42 });
    return { path, handlers, onOpenDiff, onRevealFile };
  }

  it.each([
    ["some file (copy).MD", "M"],
    ["photo.PNG", "??"],
    ["output.LOG", "A"],
    [".gitignore", " M"],
    ["Dockerfile", "R"],
    ["events.jsonl", "AM"],
  ])("opens supported %s (%s) exactly once without other navigation", (name, status) => {
    const { path, handlers, onOpenDiff, onRevealFile } = renderFileMenu(name, status);
    const action = screen.getByRole("button", { name: "Open in Pivan" });
    expect(action.nextElementSibling).toHaveTextContent("Open with System App");
    fireEvent.click(action);
    expect(handlers.onOpenInPivan).toHaveBeenCalledExactlyOnceWith(path);
    expect(screen.queryByText("Open in Pivan")).toBeNull();
    expect(onOpenDiff).not.toHaveBeenCalled();
    expect(onRevealFile).not.toHaveBeenCalled();
    expect(handlers.onOpenWithSystemApp).not.toHaveBeenCalled();
    expect(handlers.onDeleteEntry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(name));
    expect(onOpenDiff).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["removed.md", " D"],
    ["removed.txt", "MD"],
    ["archive.zip", "??"],
    ["document.pdf", "M"],
    ["binary.bin", "A"],
  ])("omits internal opening for %s (%s) without changing system-open", (name, status) => {
    const { path, handlers } = renderFileMenu(name, status);
    expect(screen.queryByText("Open in Pivan")).toBeNull();
    fireEvent.click(screen.getByText("Open with System App"));
    expect(handlers.onOpenWithSystemApp).toHaveBeenCalledExactlyOnceWith(path);
    expect(handlers.onOpenInPivan).not.toHaveBeenCalled();
  });

  it("omits internal opening without a supplied handler", () => {
    renderFileMenu("README.md", "M", false);
    expect(screen.queryByText("Open in Pivan")).toBeNull();
  });

  it("hides Delete for deleted diff entries", () => {
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={{
          ...repoStatus,
          files: [
            {
              path: "/ws/repos/ai-mvps/removed.md",
              repoRelativePath: "ai-mvps/removed.md",
              status: "D",
            },
          ],
        }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
        fileContextMenuHandlers={{
          rootPath: "/ws",
          onOpenWithSystemApp: vi.fn(async () => undefined),
          onCreateDirectory: vi.fn(),
          onCreateMarkdownFile: vi.fn(),
          onCreateTextFile: vi.fn(),
          onDeleteEntry: vi.fn(),
        }}
      />,
    );

    fireEvent.contextMenu(screen.getByText("removed.md"), { clientX: 30, clientY: 42 });

    expect(screen.getByText("Open with System App")).toBeDefined();
    expect(screen.queryByText("Delete file")).toBeNull();
  });
});
