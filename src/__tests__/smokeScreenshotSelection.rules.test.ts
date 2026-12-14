import { describe, expect, it } from "vitest";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { chooseSmokeScreenshot } from "../features/cockpit/state/smokeScreenshotThunks";
import { selectSmokeScreenshotSelection } from "../store/selectors/uiPrefsSelectors";
import {
  agentIdle,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionCleared, sessionRemoved, taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

function setup() {
  const task = makeTaskSummary({ id: "T1494", slug: "recall" });
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
  for (const id of [1, 2]) {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: id, rpcSessionId: `rpc-${id}` }));
    store.dispatch(taskRemembered({ sessionId: id, taskPath: task.path }));
    store.dispatch(userLiveSessionChanged(id));
    store.dispatch(
      chooseSmokeScreenshot({
        cockpitSessionId: id,
        rpcSessionId: `rpc-${id}`,
        workspaceRoot: "/ws",
        taskPath: task.path,
        name: `${id}.png`,
      }),
    );
  }
  store.dispatch(userLiveSessionChanged(1));
  const gesture = chooseSmokeScreenshot({
    cockpitSessionId: 1,
    rpcSessionId: "rpc-1",
    workspaceRoot: "/ws",
    taskPath: task.path,
    name: "late.png",
  });
  const selected = (id = 1, rpc = `rpc-${id}`, root = "/ws", path = task.path) =>
    selectSmokeScreenshotSelection(store.getState(), id, rpc, root, path)?.name ?? null;
  return { store, task, gesture, selected };
}

describe("open-session Smoke intent", () => {
  it("is nonpersisted, independent, and never carries image resources", () => {
    const { store, selected } = setup();
    expect(selected()).toBe("1.png");
    expect(selected(2)).toBe("2.png");
    expect(store.getState().uiPrefs.smokeScreenshotBySession[1]).toEqual({
      rpcSessionId: "rpc-1",
      workspaceRoot: "/ws",
      taskPath: makeTaskSummary({ id: "T1494", slug: "recall" }).path,
      name: "1.png",
    });
    expect(createTestStore().getState().uiPrefs.smokeScreenshotBySession).toEqual({});
    expect(selected(1, "foreign")).toBeNull();
    expect(selected(1, "rpc-1", "/other")).toBeNull();
    expect(selected(1, "rpc-1", "/ws", "/other-task")).toBeNull();
  });

  it("keeps presentation and filename in the same guarded bookmark", () => {
    const { store, task, selected } = setup();
    store.dispatch(
      chooseSmokeScreenshot({
        cockpitSessionId: 1,
        rpcSessionId: "rpc-1",
        workspaceRoot: "/ws",
        taskPath: task.path,
        name: "1.png",
        presentation: "gallery",
      }),
    );
    expect(selected()).toBe("1.png");
    expect(
      selectSmokeScreenshotSelection(store.getState(), 1, "rpc-1", "/ws", task.path)?.presentation,
    ).toBe("gallery");
    expect(
      selectSmokeScreenshotSelection(store.getState(), 1, "foreign", "/ws", task.path),
    ).toBeNull();
    expect(
      selectSmokeScreenshotSelection(store.getState(), 2, "rpc-2", "/ws", task.path)?.name,
    ).toBe("2.png");
  });

  it.each(["remove", "unregister", "remap", "task", "workspace"] as const)(
    "invalidates %s and rejects a captured stale gesture without recreating it",
    (change) => {
      const { store, task, gesture, selected } = setup();
      if (change === "remove") {
        store.dispatch(sessionRemoved(1));
        store.dispatch(piRpcSessionUnregistered(1));
      }
      if (change === "unregister") store.dispatch(piRpcSessionUnregistered(1));
      if (change === "remap")
        store.dispatch(
          piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "replacement" }),
        );
      if (change === "task")
        store.dispatch(taskRemembered({ sessionId: 1, taskPath: `${task.path}-other` }));
      if (change === "workspace")
        store.dispatch(workspaceLoaded({ ...makePivanWorkspaceWithTasks([task]), root: "/other" }));
      store.dispatch(gesture);
      expect(selected()).toBeNull();
      expect(store.getState().uiPrefs.smokeScreenshotBySession[1]).toBeUndefined();
      if (change !== "workspace") expect(selected(2)).toBe("2.png");
    },
  );

  it("retains intent on Idle, fact clear, repeated registration, and same-root refresh", () => {
    const { store, task, selected } = setup();
    store.dispatch(agentIdle({ sessionId: 1 }));
    store.dispatch(sessionCleared(1));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-1" }));
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
    expect(selected()).toBe("1.png");
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: null }));
    expect(selected()).toBeNull();
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    expect(selected()).toBeNull();
  });

  it("reused IDs start blank and a foreign active-session gesture cannot write", () => {
    const { store, task, gesture, selected } = setup();
    store.dispatch(userLiveSessionChanged(2));
    store.dispatch(gesture);
    expect(selected()).toBe("1.png");
    store.dispatch(sessionRemoved(1));
    store.dispatch(piRpcSessionUnregistered(1));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-new" }));
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    store.dispatch(userLiveSessionChanged(1));
    store.dispatch(gesture);
    expect(selected(1, "rpc-new")).toBeNull();
    expect(selected(2)).toBe("2.png");
  });
});
