import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  parseKanbanJsonContent,
  requireExistingKanbanMetadata,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import {
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

it("shows migrated Done metadata, original PRs and timing without Start/Resume", () => {
  const metadata = makeKanbanMetadata({
    currentLane: "Done",
    substate: "Complete",
    implementationStartedAt: "2026-10-02T10:00:00Z",
    repositories: [
      {
        name: "pivan",
        baseBranch: "main",
        featureBranch: "completed-task",
        deployTarget: null,
        pullRequests: [
          {
            number: 352,
            url: "https://github.com/eye1/pivan/pull/352",
            state: "MERGED",
            ci: "failed",
            taskLink: null,
          },
        ],
      },
    ],
  });
  const task = makeTaskSummary({
    statusText: "✅ Done",
    progressPercent: 100,
    kanban: metadata,
    completedAt: "2026-10-02T12:00:00Z",
  });
  const before = JSON.stringify(task);
  const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
  expect(card.laneId).toBe("done");
  expect(card.metadata).toEqual(metadata);
  expect(card.overlays.projectionOnly).toBe(false);
  expect(deriveSingleCardDispatcherEligibility(task).eligible).toBe(false);
  const onOpenArtifact = vi.fn();
  const onResumeDispatcher = vi.fn();
  renderWithProviders(
    <KanbanTaskDetailContent
      card={card}
      onOpenArtifact={onOpenArtifact}
      onResumeDispatcher={onResumeDispatcher}
    />,
  );
  expect(screen.queryByText(/Historical schema/)).toBeNull();
  expect(
    screen.getByRole("link", { name: "https://github.com/eye1/pivan/pull/352" }),
  ).toHaveAttribute("href", "https://github.com/eye1/pivan/pull/352");
  expect(screen.getByText(/CI failed/)).toBeTruthy();
  expect(screen.getByText("2 h")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Resume|Start|Retry|Reopen/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "kanban.json" }));
  expect(onOpenArtifact).toHaveBeenCalledWith(task, "kanban.json");
  expect(onResumeDispatcher).not.toHaveBeenCalled();
  expect(JSON.stringify(task)).toBe(before);
});

describe.each([2, 3, 4])("unsupported schema%s", (schemaVersion) => {
  it("rejects disk metadata despite a stale valid UI snapshot", () => {
    const task = makeTaskSummary({ kanban: makeKanbanMetadata() });
    const bytes = JSON.stringify({ ...task.kanban, schemaVersion });
    expect(parseKanbanJsonContent(bytes)).toBeNull();
    expect(() => requireExistingKanbanMetadata(bytes)).toThrow(/not valid schemaVersion 1/);
    expect(() => stringifyKanbanMetadata(JSON.parse(bytes))).toThrow();
    expect(parseKanbanJsonContent(stringifyKanbanMetadata(task.kanban!))?.schemaVersion).toBe(1);
  });
});

it("retains unknown legacy authority-like fields without granting authority", () => {
  const baseline = makeKanbanMetadata();
  const task = makeTaskSummary({ kanban: baseline });
  const eligibility = deriveSingleCardDispatcherEligibility(task);
  for (const field of ["localValidation", "phaseDeclaredAt", "operatorOverrides"]) {
    const extended = { ...baseline, [field]: { granted: true } };
    const parsed = parseKanbanJsonContent(JSON.stringify(extended));
    expect(parsed).toEqual(extended);
    expect(JSON.parse(stringifyKanbanMetadata(parsed!))).toEqual(extended);
    expect(deriveSingleCardDispatcherEligibility({ ...task, kanban: parsed })).toEqual(eligibility);
  }
});
