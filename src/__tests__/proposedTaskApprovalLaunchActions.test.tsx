import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import type { PiSessionShellContextValue } from "../features/session-launch/hooks/usePiSessionShell";
import { makeTaskSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";

function Harness({
  openPiSession,
  hideKanbanBoard,
}: {
  openPiSession: PiSessionShellContextValue["openPiSession"];
  hideKanbanBoard: () => void;
}) {
  const actions = useEditorPiSessionLaunchActions({
    workspaceRoot: "/ws",
    allReposGitStatus: null,
    harnessDivergenceIndicator: { visible: false },
    workspaceCiMonitorRecord: null,
    ciMonitorInFlight: false,
    ciMonitorLastSweepAt: null,
    ciMonitorLastError: null,
    hideKanbanBoard,
    openPiSession,
  });
  const task = makeTaskSummary({
    id: "T0178",
    slug: "repo-path-source-alias-support",
    path: "/ws/epics/E0001-harness-improvements/T0178-repo-path-source-alias-support",
    statusText: "🔵 Proposed",
    taskCreationState: "creating",
  });
  return (
    <button type="button" onClick={() => actions.startProposedTaskApproval(task)}>
      launch approval
    </button>
  );
}

describe("proposed task approval launch action", () => {
  it("opens an ordinary Pi session with a review-only approval prompt", () => {
    const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => "approval");
    const hideKanbanBoard = vi.fn();
    renderWithProviders(
      <Harness openPiSession={openPiSession} hideKanbanBoard={hideKanbanBoard} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "launch approval" }));

    expect(hideKanbanBoard).toHaveBeenCalledTimes(1);
    expect(openPiSession).toHaveBeenCalledTimes(1);
    const options = openPiSession.mock.calls[0]?.[0];
    expect(options?.label).toBe("Review proposal · T0178");
    expect(options?.sessionName).toBe("Review proposal · T0178");
    expect(options?.showCockpit).toBe(true);
    expect(options?.shellContext).toMatchObject({
      epicId: "E0001",
      epicPath: "/ws/epics/E0001-harness-improvements",
      taskPath: "/ws/epics/E0001-harness-improvements/T0178-repo-path-source-alias-support",
    });
    expect(options?.initialPrompt).toContain("proposal-approval session for T0178");
    expect(options?.initialPrompt).toContain("Do not run pivan-harness task-start");
    expect(options?.initialPrompt).not.toContain("approval has already been granted");
  });
});
