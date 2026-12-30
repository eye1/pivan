import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import {
  ActivePiSessionContext,
  PiSessionShellContext,
} from "../features/session-launch/hooks/usePiSessionShell";
import { PiSessionsSidebarPane } from "../features/session-launch/ui/PiSessionShellPresentation";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";
import { renderWithProviders } from "./test-utils";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

it("says on Duty's row and Brief tab how many questions wait for the operator", () => {
  const shell = createPiSessionShellMock({
    tabs: [
      {
        sessionId: "duty",
        cockpitSessionId: 1,
        label: "Duty",
        status: "idle",
        groupId: "E0001",
        displayRole: "duty",
      },
    ],
  });
  const { store } = renderWithProviders(
    <PiSessionShellContext.Provider value={shell.value}>
      <ActivePiSessionContext.Provider value="duty">
        <PiSessionsSidebarPane />
        <TaskCockpitTabs
          activeTab="session"
          hasAssignedTask={false}
          tabAvailability={{
            techSpec: false,
            friction: false,
            smoke: false,
            git: false,
            epicBrief: true,
          }}
          frictionBadge={null}
          smokeBadgeCount={0}
          gitBadgeCount={0}
          checklistProgress={null}
          briefQuestions={2}
          onSelectTab={vi.fn()}
        />
      </ActivePiSessionContext.Provider>
    </PiSessionShellContext.Provider>,
  );
  const row = () => screen.getByRole("tab", { name: /Duty/ }).parentElement!;
  expect(row()).not.toHaveTextContent("question");
  store.dispatch(piRpcSlice.actions.sessionConnecting("duty"));
  store.dispatch(
    piRpcSlice.actions.sessionPathUpdated({
      sessionId: "duty",
      sessionPath: "/duty.jsonl",
      openQuestions: 2,
    }),
  );
  return vi.waitFor(() => {
    expect(within(row()).getByText("2 questions")).toBeVisible();
    expect(screen.getByRole("button", { name: "Brief, 2 questions for you" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open brief: 2 questions for you" }));
    expect(shell.value.selectPiSession).toHaveBeenCalledWith("duty");
    expect(store.getState().uiPrefs).toMatchObject({
      activeCockpitRailPanel: "brief",
      epicBriefPanelOwner: "duty",
    });
  });
});
