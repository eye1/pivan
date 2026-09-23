import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TaskCockpitDiffTab } from "../features/cockpit/ui/TaskCockpitDiffTab";
import type { CockpitSessionFile, EditRecord } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

const { mockCockpitDiffPane } = vi.hoisted(() => ({
  mockCockpitDiffPane: vi.fn(() => <div data-testid="diff-pane" />),
}));

vi.mock("../features/cockpit/ui/CockpitDiffPane", () => ({
  CockpitDiffPane: mockCockpitDiffPane,
}));

vi.mock("../features/cockpit/ui/CockpitSessionFileList", () => ({
  CockpitSessionFileList: vi.fn(() => <div data-testid="session-file-list" />),
}));

function makeSessionFile(path: string, editCount: number): CockpitSessionFile {
  const edits: EditRecord[] = Array.from({ length: editCount }, (_, index) =>
    makeEditRecord(1000 + index, index === 0 ? "old" : `new ${index - 1}`, `new ${index}`),
  );

  return {
    path,
    firstEditTs: edits[0]?.ts ?? 0,
    lastEditTs: edits[edits.length - 1]?.ts ?? 0,
    edits,
    editCount: edits.length,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: 0,
  };
}

function renderDiffTab(overrides: Partial<Parameters<typeof TaskCockpitDiffTab>[0]> = {}) {
  const defaultFiles = [makeSessionFile("/ws/repos/pivan/src/App.tsx", 2)];
  const harnessFile = makeSessionFile("/ws/epics/E0005/T0818/checklist.md", 2);

  const props: Parameters<typeof TaskCockpitDiffTab>[0] = {
    files: defaultFiles,
    defaultFiles,
    filesIncludingHarness: [...defaultFiles, harnessFile],
    selected: null,
    followLatest: false,
    includeHarnessFiles: false,
    workspaceRoot: "/ws",
    onIncludeHarnessFilesChange: vi.fn(),
    onSelect: vi.fn(),
    onRevealFile: vi.fn(),
    onOpenAgentDiffTab: vi.fn(),
    onFollowLatestChange: vi.fn(),
    ...overrides,
  };

  const result = render(<TaskCockpitDiffTab {...props} />);
  return { ...result, props };
}

describe("TaskCockpitDiffTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the summary and both Diff browsing toggles in one toolbar cluster", () => {
    renderDiffTab();

    expect(screen.getByText("Showing 2 edits across 1 file")).toBeTruthy();

    const cluster = screen.getByLabelText("Diff browsing controls");
    const includeHarness = within(cluster).getByRole("button", {
      name: /Include harness\/task-state edits \+2 edits, 1 file/,
    });
    const followLatest = within(cluster).getByRole("button", { name: "Pinned" });

    expect(includeHarness.getAttribute("aria-pressed")).toBe("false");
    expect(followLatest.getAttribute("aria-pressed")).toBe("false");
  });

  it("toggles include-harness and follow-latest state through toolbar controls", () => {
    const onIncludeHarnessFilesChange = vi.fn();
    const onFollowLatestChange = vi.fn();
    renderDiffTab({ onIncludeHarnessFilesChange, onFollowLatestChange, followLatest: true });

    const cluster = screen.getByLabelText("Diff browsing controls");
    fireEvent.click(
      within(cluster).getByRole("button", { name: /Include harness\/task-state edits/ }),
    );
    fireEvent.click(within(cluster).getByRole("button", { name: "Following latest" }));

    expect(onIncludeHarnessFilesChange).toHaveBeenCalledWith(true);
    expect(onFollowLatestChange).toHaveBeenCalledWith(false);
  });

  it("keeps the selected-file pane free of follow-latest ownership props", () => {
    renderDiffTab({ followLatest: true });

    expect(mockCockpitDiffPane).toHaveBeenCalledWith(
      expect.not.objectContaining({
        followLatest: expect.anything(),
        onFollowLatestChange: expect.anything(),
      }),
      undefined,
    );
  });
});
