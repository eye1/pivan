import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { clearActivity, sessionConnecting } from "../features/session-interaction/state/piRpcSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderTaskCockpit } from "./factories/taskCockpit";

vi.mock("../features/session-launch/hooks/usePiSessionShell", async () => ({
  usePiSessionShell: () => shell.value,
}));
const shell = await vi.hoisted(async () =>
  (await import("./factories/piSessionShellMocks")).createPiSessionShellMock(),
);
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  listTaskScreenshots: async () => [],
}));

it("shows only the live creator’s request and replaces it with the assigned task brief", () => {
  const task = makeTaskSummary({ goalText: "The assigned task goal." });
  const store = createTestStore({
    workspace: {
      ...createTestStore().getState().workspace,
      summary: makePivanWorkspaceWithTasks([task]),
    },
  });
  const idea = "Improve the **summary**.\nKeep <strong>this</strong> literal.";
  const brief = "Make <billing> easier to scan.";
  const oldIdea = "Detailed request from an older caller.";
  for (const [id, label, input, delegated] of [
    [1, "Custom template", idea, { brief }],
    [2, "General task", oldIdea, { brief: null }],
    [3, "Friction scan", "", undefined],
  ] as const) {
    store.dispatch(sessionConnecting(`creator-${id}`));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: id,
        rpcSessionId: `creator-${id}`,
        launchIdentity: {
          role: "creator",
          createIntake: {
            taskTypeLabel: label,
            idea: input,
            delegated,
            activityIdentityGeneration: 1,
          },
        },
      }),
    );
  }
  renderTaskCockpit(store);
  const request = { name: "Create request" };
  expect(screen.queryByRole("button", request)).toBeNull();
  act(() => store.dispatch(userLiveSessionChanged(1)));
  expect(screen.getByText("No live task")).toBeVisible();
  fireEvent.click(screen.getByRole("button", request));
  const details = () => screen.getByText("Details", { selector: "summary" });
  const literalDetails = screen.getByText(/Improve the \*\*summary\*\*/);
  expect(screen.getByText("Type: Custom template")).toBeVisible();
  expect(screen.getByText(brief)).toBeVisible();
  expect(screen.getByRole("dialog", request).querySelector("billing")).toBeNull();
  expect(literalDetails).not.toBeVisible();
  fireEvent.click(details());
  expect(literalDetails).toBeVisible();
  expect(literalDetails.textContent).toBe(idea);
  expect(literalDetails.querySelector("strong")).toBeNull();

  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(screen.queryByRole("dialog", request)).toBeNull();
  fireEvent.click(screen.getByRole("button", request));
  expect(screen.getByText("Type: General task")).toBeVisible();
  expect(screen.queryByText(brief)).toBeNull();
  expect(screen.getAllByText(oldIdea)).toHaveLength(1);
  expect(screen.getByText(oldIdea)).not.toBeVisible();
  fireEvent.click(details());
  expect(screen.getByText(oldIdea)).toBeVisible();

  act(() => store.dispatch(userLiveSessionChanged(3)));
  fireEvent.click(screen.getByRole("button", request));
  expect(screen.getByRole("dialog", request).textContent).toBe(
    "Type: Friction scan\n\nNo rough idea was given.",
  );
  expect(screen.queryByText("Details", { selector: "summary" })).toBeNull();

  act(() => store.dispatch(userLiveSessionChanged(1)));
  fireEvent.click(screen.getByRole("button", request));
  expect(screen.getByText(/Improve the \*\*summary\*\*/)).not.toBeVisible();

  act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path })));
  expect(screen.queryByRole("button", request)).toBeNull();
  expect(screen.queryByRole("dialog", request)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
  expect(screen.getByRole("dialog", { name: "Task brief" })).toHaveTextContent(task.goalText!);

  act(() => store.dispatch(userLiveSessionChanged(2)));
  fireEvent.click(screen.getByRole("button", request));
  act(() => store.dispatch(clearActivity({ sessionId: "creator-2", identityChanged: true })));
  expect(screen.queryByRole("button", request)).toBeNull();
  expect(screen.queryByRole("dialog", request)).toBeNull();
});
