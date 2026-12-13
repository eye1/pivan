import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { sessionConnecting } from "../features/session-interaction/state/piRpcSlice";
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

it("replaces the live creator's literal intake with the assigned task brief", () => {
  const task = makeTaskSummary({ goalText: "The assigned task goal." });
  const store = createTestStore({
    workspace: {
      ...createTestStore().getState().workspace,
      summary: makePivanWorkspaceWithTasks([task]),
    },
  });
  const idea = "Improve the **summary**.\nKeep <strong>this</strong> literal.";
  for (const [id, label, input] of [
    [1, "Custom template", idea],
    [2, "Friction scan", ""],
  ] as const) {
    store.dispatch(sessionConnecting(`creator-${id}`));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: id,
        rpcSessionId: `creator-${id}`,
        launchIdentity: {
          role: "creator",
          createIntake: { taskTypeLabel: label, idea: input, activityIdentityGeneration: 1 },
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
  const literalIntake = screen.getByRole("dialog", request);
  expect(literalIntake.textContent).toBe(`Type: Custom template\n\n${idea}`);
  expect(literalIntake.querySelector("strong")).toBeNull();

  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(screen.queryByRole("dialog", request)).toBeNull();
  fireEvent.click(screen.getByRole("button", request));
  expect(screen.getByRole("dialog", request).textContent).toBe(
    "Type: Friction scan\n\nNo rough idea was given.",
  );
  act(() => store.dispatch(userLiveSessionChanged(1)));
  fireEvent.click(screen.getByRole("button", request));
  expect(screen.getByRole("dialog", request).textContent).toContain(idea);

  act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path })));
  expect(screen.queryByRole("button", request)).toBeNull();
  expect(screen.queryByRole("dialog", request)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
  expect(screen.getByRole("dialog", { name: "Task brief" })).toHaveTextContent(task.goalText!);
});
