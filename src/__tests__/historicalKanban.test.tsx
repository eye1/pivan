import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HistoricalKanban } from "../shared/kanban";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  kanbanMetadataFromTask,
  parseKanbanJsonContent,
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

describe.each([2, 3] as const)("schema%s historical display", (schemaVersion) => {
  const history: HistoricalKanban = {
    kind: "completed-read-only",
    schemaVersion,
    repositories: [
      {
        name: "pivan",
        baseBranch: "main",
        featureBranch: "historical-task",
        deployTarget: null,
        pullRequests: [
          {
            number: 352,
            url: "https://github.com/eye1/pivan/pull/352",
            state: "MERGED",
            ci: "passed",
            taskLink: null,
          },
        ],
      },
    ],
  };
  it("shows Done history and safe recorded PR details without executable metadata or actions", () => {
    const task = makeTaskSummary({
      statusText: "✅ Done",
      progressPercent: 100,
      kanban: null,
      historicalKanban: history,
    });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    expect(card.laneId).toBe("done");
    expect(card.metadata).toBeNull();
    expect(card.overlays.projectionOnly).toBe(false);
    const onOpenArtifact = vi.fn();
    const onResumeDispatcher = vi.fn();
    renderWithProviders(
      <KanbanTaskDetailContent
        card={card}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(
      `Historical schema${schemaVersion} · read-only`,
    );
    expect(
      screen.getByRole("link", { name: history.repositories[0].pullRequests[0].url! }),
    ).toHaveAttribute("href", "https://github.com/eye1/pivan/pull/352");
    expect(screen.queryByRole("button", { name: /Resume|Start|Retry|Reopen/ })).toBeNull();
    expect(screen.queryByLabelText("Current blockers and gates")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "kanban.json" }));
    expect(onOpenArtifact).toHaveBeenCalledWith(task, "kanban.json");
    expect(onResumeDispatcher).not.toHaveBeenCalled();
  });
  it("refuses stale status/metadata and never serializes a historical projection", () => {
    const task = makeTaskSummary({
      statusText: "🟡 Not started",
      kanban: makeKanbanMetadata(),
      historicalKanban: history,
    });
    expect(deriveSingleCardDispatcherEligibility(task).eligible).toBe(false);
    expect(() => kanbanMetadataFromTask(task, null)).toThrow(/read-only/);
    expect(() =>
      kanbanMetadataFromTask(task, stringifyKanbanMetadata(makeKanbanMetadata())),
    ).toThrow(/read-only/);
    expect(parseKanbanJsonContent(JSON.stringify(history))).toBeNull();
    expect(
      parseKanbanJsonContent(
        JSON.stringify({ ...makeKanbanMetadata(), schemaVersion, extra: true }),
      ),
    ).toBeNull();
    expect(
      parseKanbanJsonContent(stringifyKanbanMetadata(makeKanbanMetadata()))?.schemaVersion,
    ).toBe(1);
  });
});
