import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ChecklistStructuredPane,
  TaskStatusCockpitMeta,
} from "../shared/ui/StructuredChecklistPane";
import { parseChecklistDocument } from "../shared/documents/checklist-parser";
import { makeTaskArtifactTab, makeTaskSummary } from "./factories/index";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({
    readWorkspaceAssetDataUrl: async () => "data:image/png;base64,abc",
  });
});
vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: workspace.mocks.readWorkspaceAssetDataUrl,
}));
beforeEach(() => workspace.reset());

function preview(content: string, mode: "natural" | "cockpit" = "natural") {
  const tab = makeTaskArtifactTab({ content });
  return render(
    <ChecklistStructuredPane
      tab={tab}
      document={parseChecklistDocument(content)}
      onOpenMarkdownLink={vi.fn()}
      mode={mode}
    />,
  );
}

describe("ChecklistStructuredPane", () => {
  it("shows item-only cancellation and derived metadata, leaving pending children active", () => {
    const { container } = preview(
      "## Status: 🟡 In progress\n**Progress:** 99%\n## Phases\n### Phase 1 — Work\n- [-] Parent\n  - [x] Finished\n  - [ ] Pending\n- [-] Removed",
    );
    expect(screen.getAllByLabelText("Cancelled")).toHaveLength(2);
    expect(screen.getByText("Derived progress: 50%")).toBeTruthy();
    expect(screen.queryByText(/99%/)).toBeNull();
    expect(container.querySelector(".phase-card.done")).toBeNull();
    expect(container.querySelectorAll(".checklist-check.todo")).toHaveLength(1);
  });

  it.each(["natural", "cockpit"] as const)(
    "hides legacy headings and complete bodies in %s mode",
    (mode) => {
      const { container } = preview(
        "# Task T0001 — Example\n## 👉 What's left\n### Hidden group\n- [x] Stale summary\nHidden prose\n## Phases\n### Phase 3 — Rust tests\n- [ ] Real work\n## Outputs\n- [x] File\n## Notes\nSome **bold** notes.",
        mode,
      );
      expect(container.textContent).not.toMatch(
        /What's left|Stale summary|Hidden prose|Hidden group|Resume/,
      );
      expect(container.querySelector(".checklist-collapse-toggle")).toBeNull();
      expect(screen.getByText("Real work")).toBeTruthy();
      expect(screen.getByText("Rust tests")).toBeTruthy();
      if (mode === "natural") {
        expect(screen.getByText("File")).toBeTruthy();
        expect(container.querySelector("strong")?.textContent).toBe("bold");
      } else {
        expect(screen.queryByText("File")).toBeNull();
        expect(screen.queryByText("bold")).toBeNull();
        expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
      }
    },
  );

  it.each(["natural", "cockpit"] as const)(
    "has no panel for a legacy-only checklist in %s mode",
    (mode) => {
      const { container } = preview("## What's left\n- [ ] Hidden task", mode);
      expect(container.textContent).toBe("");
      expect(container.querySelector(".checklist-panel")).toBeNull();
    },
  );

  it("renders intro and narrative markdown in natural mode", () => {
    const { container } = preview(
      "# Task T0001 — Example\n## Goal\nHello world.\n## Phases\n- [x] Phase 1 — Hook tests\n  - [x] done\n## Notes\nSome **bold** notes.",
    );
    expect(screen.getByText("Overview")).toBeTruthy();
    expect(screen.getByText("Hello world.")).toBeTruthy();
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector(".phase-list")).toBeTruthy();
    expect(container.querySelector(".phase-card.done")).toBeTruthy();
  });

  it("skips empty reader-facing headings even with legacy capitalization or decoration", () => {
    const { container } = preview("## gOaL\n## ✅ Dependencies\n## NOTES");
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
  });

  it("renders Outputs with summary and items", () => {
    const { container } = preview("## Outputs\n- [ ] Test files");
    expect(container.querySelector(".checklist-panel-eyebrow")?.textContent).toBe("Deliverables");
    expect(screen.getByText("Test files")).toBeTruthy();
    expect(screen.getByText("0/1 done")).toBeTruthy();
  });

  it("orders Cockpit phase cards: unfinished in document order, then completed in reverse", () => {
    const { container } = preview(
      "## Phases\n### Phase 1 — First\n- [x] A\n### Phase 2 — Second\n- [ ] B\n### Phase 3 — Third\n- [x] C\n### Phase 4 — Fourth\n- [ ] D\n### Phase 5 — Fifth\n- [x] E",
      "cockpit",
    );
    const titles = [...container.querySelectorAll(".phase-title")].map((node) => node.textContent);
    expect(titles).toEqual(["Second", "Fourth", "Fifth", "Third", "First"]);
  });

  it("reverses an all-complete Cockpit checklist without changing labels or item order", () => {
    const { container } = preview(
      "## Phases\n### Phase 1 — One\n- [x] Alpha\n- [x] Beta\n### Phase 2 — Two\n- [x] Gamma\n### Phase 3 — Three\n- [-] Delta",
      "cockpit",
    );
    const indexes = [...container.querySelectorAll(".phase-index")].map((node) => node.textContent);
    expect(indexes).toEqual(["Phase 3", "Phase 2", "Phase 1"]);
    expect(container.querySelectorAll(".phase-card.done")).toHaveLength(3);
    const phaseOneCard = [...container.querySelectorAll(".phase-card")][2]!;
    expect(
      [...phaseOneCard.querySelectorAll(".checklist-item-text")].map((n) => n.textContent),
    ).toEqual(["Alpha", "Beta"]);
  });

  it("keeps Editor natural mode in document order for mixed and all-complete phases", () => {
    const mixed = preview(
      "## Phases\n### Phase 1 — First\n- [x] A\n### Phase 2 — Second\n- [ ] B\n### Phase 3 — Third\n- [x] C",
    );
    const mixedTitles = [...mixed.container.querySelectorAll(".phase-title")].map(
      (node) => node.textContent,
    );
    expect(mixedTitles).toEqual(["Second", "First", "Third"]);
    mixed.unmount();

    const complete = preview(
      "## Phases\n### Phase 1 — First\n- [x] A\n### Phase 2 — Second\n- [x] B",
    );
    const completeTitles = [...complete.container.querySelectorAll(".phase-title")].map(
      (node) => node.textContent,
    );
    expect(completeTitles).toEqual(["First", "Second"]);
  });

  it("renders and sorts individual historical phase headings in Cockpit", () => {
    const { container } = preview(
      "## Phase 1 — Finished\n- [x] Old work\n## Phase 2 — Active\n- [ ] Test details here.",
      "cockpit",
    );
    const titles = [...container.querySelectorAll(".phase-title")].map((node) => node.textContent);
    expect(titles).toEqual(["Active", "Finished"]);
    expect(screen.getByText("Test details here.")).toBeTruthy();
    expect(container.querySelectorAll(".phase-card.done")).toHaveLength(1);
  });
});

describe("TaskStatusCockpitMeta", () => {
  it("uses an optional presentation chip instead of the lane, then restores the default lane", () => {
    const task = makeTaskSummary();
    const { rerender } = render(
      <TaskStatusCockpitMeta
        task={task}
        kanbanLaneTitle="QA"
        contextChip={<span aria-label="Custom context">Context</span>}
      />,
    );
    const chip = screen.getByLabelText("Custom context");
    expect(chip.previousElementSibling?.classList.contains("task-status-badge")).toBe(true);
    expect(chip.nextElementSibling?.classList.contains("task-progress")).toBe(true);
    expect(screen.queryByLabelText("Kanban lane: QA")).toBeNull();
    expect(screen.getByText("50%")).toBeTruthy();
    rerender(<TaskStatusCockpitMeta task={task} kanbanLaneTitle="QA" contextChip={null} />);
    expect(screen.getByLabelText("Kanban lane: QA")).toBeTruthy();
    expect(screen.queryByLabelText("Custom context")).toBeNull();
  });
  it.each(["Intake", "Implementation", "QA", "Review/PR", "Integrate", "Done"])(
    "renders the read-only %s lane label",
    (kanbanLaneTitle) => {
      render(<TaskStatusCockpitMeta task={makeTaskSummary()} kanbanLaneTitle={kanbanLaneTitle} />);
      const chip = screen.getByLabelText(`Kanban lane: ${kanbanLaneTitle}`);
      expect(chip.textContent).toBe(kanbanLaneTitle);
      expect(chip.tagName).toBe("SPAN");
      expect(chip.hasAttribute("tabindex")).toBe(false);
    },
  );

  it.each([undefined, null, ""])(
    "omits unavailable lane %s without changing progress",
    (kanbanLaneTitle) => {
      const { container } = render(
        <TaskStatusCockpitMeta task={makeTaskSummary()} kanbanLaneTitle={kanbanLaneTitle} />,
      );
      expect(container.querySelector(".task-cockpit-lane-chip")).toBeNull();
      expect(container.querySelector(".task-status-badge")).toBeTruthy();
      expect(container.querySelector(".task-progress")).toBeTruthy();
      expect(screen.getByText("50%")).toBeTruthy();
    },
  );
  it("renders task status badge and progress", () => {
    const { container } = render(
      <TaskStatusCockpitMeta
        task={makeTaskSummary({
          statusText: "🟡 In progress",
          progressPercent: 65,
          progressText: "65%",
        })}
      />,
    );
    expect(container.querySelector(".task-status-cockpit-meta")).toBeTruthy();
    expect(screen.getByText("65%")).toBeTruthy();
  });
  it("handles null progress", () => {
    const { container } = render(
      <TaskStatusCockpitMeta
        task={makeTaskSummary({ progressPercent: null, progressText: null })}
      />,
    );
    expect(container.querySelector(".task-status-cockpit-meta")).toBeTruthy();
    expect(screen.getByText("0%")).toBeTruthy();
  });
});
