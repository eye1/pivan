import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import {
  TaskCockpitFrictionTab,
  TaskCockpitPlanTab,
} from "../features/cockpit/ui/TaskCockpitArtifactPanes";
import { MarkdownPreviewPane } from "../features/editor/ui/MarkdownPreviewPane";
import { parseFrictionEntries } from "../features/cockpit/domain/friction-parser";
import { makeTaskArtifactTab, makeTaskSummary } from "./factories/index";

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(async () => "data:image/png;base64,abc"),
}));

const path = "/ws/epics/E0005/T1263/friction.md";
const intro =
  "# Friction — Task\n\nRetained context and [intro link](checklist.md).\n\n```md\n### 2099-01-01 10:00 — Intro example\n```";
const content = [
  intro,
  "### 2026-10-08 13:04 — Earlier tie",
  "- Scope: task\n- Category: learning\n- Finding: Earlier body\n- Evidence: test\n- Routed to: E0001 proposal\n- Processed: 2026-10-09 · [T0123](../T0123-example/checklist.md)",
  "### 2026-10-08 11:50 — Older finding",
  "- Finding: Older body",
  "### 2026-10-08 13:04 — Latest finding",
  "- Scope: epic\n- Category: learning\n- Finding: **Latest body**\n  continuation\n- Evidence: [plan](plan.md)\n- Routed to: epic task\n\n#### Details\n\n> nested markdown\n\n```md\n### 2099-01-01 10:00 — Body example\n```",
].join("\r\n\r\n");

function cockpit(text = content, onOpenMarkdownLink = vi.fn()) {
  return (
    <TaskCockpitFrictionTab
      task={makeTaskSummary()}
      tab={makeTaskArtifactTab({ path })}
      content={text}
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
}

describe("Cockpit Friction real presentation", () => {
  it("uses strict findings as newest-first cards with badge agreement and intact content/links", () => {
    const open = vi.fn();
    const original = content;
    const { container } = render(cockpit(content, open));
    const cards = Array.from(container.querySelectorAll<HTMLElement>(".trace-entry-card"));
    expect(cards).toHaveLength(parseFrictionEntries(content).length);
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => card.querySelector(".trace-entry-title")?.textContent)).toEqual([
      "Latest finding",
      "Earlier tie",
      "Older finding",
    ]);
    expect(cards.map((card) => card.querySelector(".trace-entry-eyebrow")?.textContent)).toEqual([
      "Unprocessed",
      "Processed",
      "Unprocessed",
    ]);
    expect(container.querySelector(".trace-overview-bar")?.textContent).toContain("Unprocessed2");
    expect(
      within(container).getByText("3", { selector: ".checklist-overview-value" }),
    ).toBeDefined();
    expect(cards[0].querySelector(".trace-entry-timestamp")?.textContent).toBe("2026-10-08 13:04");
    expect(cards[0].textContent).toContain("Scope: epic");
    expect(cards[0].textContent).toContain("Category: learning");
    expect(cards[0].textContent).toContain("continuation");
    expect(cards[0].textContent).toContain("Routed to: epic task");
    expect(cards[0].querySelector("strong")?.textContent).toBe("Latest body");
    expect(cards[0].querySelector("blockquote")?.textContent).toContain("nested markdown");
    expect(cards[0].querySelector("pre")?.textContent).toContain("Body example");
    expect(cards[0].querySelector("h3")).toBeNull();
    expect(within(cards[0]).getByRole("heading", { name: "Details" })).toBeDefined();
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
    expect(within(container).queryByRole("heading", { name: "Friction — Task" })).toBeNull();
    expect(within(container).queryByText("Retained context")).toBeNull();
    expect(within(container).queryByRole("button", { name: "intro link" })).toBeNull();
    fireEvent.click(within(cards[0]).getByRole("button", { name: "plan" }));
    fireEvent.click(within(cards[1]).getByRole("button", { name: "T0123" }));
    expect(open.mock.calls).toEqual([
      [path, "plan.md"],
      [path, "../T0123-example/checklist.md"],
    ]);
    expect(content).toBe(original);
    expect(parseFrictionEntries(content)[0].heading).toContain("Earlier tie");
    expect(container.querySelector(".task-cockpit-entry-preview")).not.toBeNull();
  });

  it("maps per-card actions to source entries through newest-first ties and duplicate headings", () => {
    const propose = vi.fn();
    const duplicate = "### 2026-10-08 13:04 — Same heading";
    const text = `${duplicate}\n- Finding: first\n\n### 2026-10-08 11:50 — Older\n- Finding: older\n\n${duplicate}\n- Finding: last\n- Routed to: E0001/T0123\n- Processed: 2026-10-09 · parked: next review`;
    const { container } = render(
      <TaskCockpitFrictionTab
        task={makeTaskSummary()}
        tab={makeTaskArtifactTab({ path })}
        content={text}
        onOpenMarkdownLink={vi.fn()}
        proposalAction={{ disabledReason: null, onPropose: propose }}
      />,
    );
    const cards = Array.from(container.querySelectorAll<HTMLElement>(".trace-entry-card"));
    cards.forEach((card) =>
      fireEvent.click(
        within(card).getByRole("button", { name: /Propose ticket for friction entry/ }),
      ),
    );
    expect(propose.mock.calls.map(([entry]) => entry.sourceIndex)).toEqual([2, 0, 1]);
    expect(propose.mock.calls.map(([entry]) => entry.body)).toEqual([
      "- Finding: last\n- Routed to: E0001/T0123\n- Processed: 2026-10-09 · parked: next review",
      "- Finding: first",
      "- Finding: older",
    ]);
    expect(within(cards[0]).getByRole("button").getAttribute("title")).toContain(
      "approval before publication",
    );
  });

  it("shows new-format Type, Layer and Recurs lines and passes the full body to the proposal action", () => {
    const propose = vi.fn();
    const text = [
      "### 2026-11-24 12:36 — task-pr ignored the worktree branch",
      "- Scope: harness",
      "- Type: tooling-breakdown",
      "- Layer: cli",
      "- Finding: derive the head from the selected worktree.",
      "- Evidence: PR 1158 needed an explicit --head.",
      "- Recurs: epics/E0007-x/T0391-y/friction.md",
    ].join("\n");
    const { container } = render(
      <TaskCockpitFrictionTab
        task={makeTaskSummary()}
        tab={makeTaskArtifactTab({ path })}
        content={text}
        onOpenMarkdownLink={vi.fn()}
        proposalAction={{ disabledReason: null, onPropose: propose }}
      />,
    );
    const card = container.querySelector<HTMLElement>(".trace-entry-card");
    expect(card?.textContent).toContain("Type: tooling-breakdown");
    expect(card?.textContent).toContain("Layer: cli");
    expect(card?.textContent).toContain("Recurs: epics/E0007-x/T0391-y/friction.md");
    expect(card?.textContent).not.toContain("Routed to");
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: /Propose ticket/ }));
    expect(propose.mock.calls[0][0].sourceIndex).toBe(0);
    expect(propose.mock.calls[0][0].body).toContain("- Layer: cli");
    expect(propose.mock.calls[0][0].body).toContain("- Recurs: epics/E0007-x/T0391-y/friction.md");
  });

  it("keeps a fully processed finding visible at zero unprocessed", () => {
    const { container } = render(
      cockpit("### 2026-10-08 11:50 — Only finding\n- Processed: archived"),
    );
    expect(within(container).getByText("Processed")).toBeVisible();
    expect(container.querySelector(".trace-overview-bar")?.textContent).toContain("Unprocessed0");
  });

  it.each([
    "",
    "# Ordinary markdown\n\nReadable fallback",
    "```md\n### 2026-10-08 11:50 — Example\n```",
    "## 2026-10-08 11:50 — Trace-only grammar",
  ])("keeps readable noncanonical fallback: %j", (text) => {
    const { container } = render(cockpit(text));
    expect(container.querySelector(".trace-entry-card")).toBeNull();
    expect(
      container.querySelector(".task-cockpit-friction-preview.task-cockpit-entry-preview"),
    ).not.toBeNull();
    expect(within(container).queryByText("No friction findings")).toBeNull();
  });

  it("preserves missing and no-task states", () => {
    const tab = makeTaskArtifactTab({ path });
    const { rerender } = render(
      <TaskCockpitFrictionTab
        task={null}
        tab={tab}
        content={content}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(within(document.body).getByText("No friction")).toBeDefined();
    rerender(
      <TaskCockpitFrictionTab
        task={makeTaskSummary()}
        tab={tab}
        content={null}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(within(document.body).getByText("No friction findings")).toBeDefined();
  });

  it("leaves editor Friction and adjacent Cockpit Plan as ordinary markdown", () => {
    const editorOpen = vi.fn();
    const { container } = render(
      <>
        <MarkdownPreviewPane
          tab={makeTaskArtifactTab({ path, content })}
          onOpenMarkdownLink={editorOpen}
        />
        <TaskCockpitPlanTab
          task={makeTaskSummary()}
          tab={makeTaskArtifactTab({ path: "/ws/plan.md" })}
          content="# Plan"
          onOpenMarkdownLink={vi.fn()}
        />
      </>,
    );
    expect(container.querySelector(".task-cockpit-entry-preview")).toBeNull();
    expect(container.querySelector(".trace-entry-card")).toBeNull();
    expect(
      within(container).queryByRole("button", { name: /Propose ticket for friction entry/ }),
    ).toBeNull();
    expect(within(container).getByRole("heading", { name: "Friction — Task" })).toBeDefined();
    expect(within(container).getByText(/Retained context/)).toBeDefined();
    fireEvent.click(within(container).getByRole("button", { name: "intro link" }));
    expect(editorOpen).toHaveBeenCalledWith("checklist.md");
    expect(
      within(container).getByRole("heading", { name: "2026-10-08 13:04 — Latest finding" }),
    ).toBeDefined();
    expect(within(container).getByRole("heading", { name: "Plan" })).toBeDefined();
  });
});
