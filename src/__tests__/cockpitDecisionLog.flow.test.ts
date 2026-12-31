import { expect, it, vi } from "vitest";
import { readWorkspaceFile } from "../services/workspace";
import { syncEpicAssistantArtifact } from "../store/thunks/harnessThunks";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { createTestStore } from "./factories";

vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  readWorkspaceFile: vi.fn(async () => "# Decisions"),
}));

it("loads the epic decision log once, clears it without IO, and leaves assigned task trace alone", async () => {
  const store = createTestStore();
  const path = "/ws/epics/E0005-pivan/decisions.md";
  const sync = (nextPath: string | null) =>
    store
      .dispatch(syncEpicAssistantArtifact({ sessionId: 1, kind: "decisions", path: nextPath }))
      .unwrap();
  await sync(path);
  expect(store.getState().sessions.byId[1]).toMatchObject({
    cockpitTracePath: path,
    cockpitTraceContent: "# Decisions",
  });
  expect(readWorkspaceFile).toHaveBeenCalledExactlyOnceWith(path);
  await sync(path);
  await sync(null);
  expect(store.getState().sessions.byId[1]).toMatchObject({
    cockpitTracePath: null,
    cockpitTraceContent: null,
  });
  store.dispatch(taskRemembered({ sessionId: 1, taskPath: "/ws/epics/E0005-pivan/T0001-task" }));
  const assigned = store.getState().sessions.byId[1];
  await sync(path);
  expect(store.getState().sessions.byId[1]).toBe(assigned);
  expect(readWorkspaceFile).toHaveBeenCalledTimes(1);
});
