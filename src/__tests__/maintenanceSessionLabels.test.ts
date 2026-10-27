import { expect, it } from "vitest";
import { selectMaintenanceSessionLabels } from "../store/selectors/harnessSelectors";
import { createTestStore } from "./factories/store";

it("uses exact RPC context, distinguishes same-task sessions and rejects stale/duplicate mappings", () => {
  const state = createTestStore().getState();
  const context = (id: number, rpc: string) => ({
    cockpitSessionId: id,
    rpcSessionId: rpc,
    runId: null,
    epicId: "E0005",
    taskId: "T1430",
    taskSlug: "maintenance",
    taskPath: "/fixture/T1430",
  });
  const input = {
    ...state,
    harness: {
      ...state.harness,
      piRpcSessionIds: [1, 2, 3, 4, 5, 6, 7],
      piRpcSessionIdByCockpitId: {
        1: "rpc-one",
        2: "rpc-two",
        3: "reused",
        4: "duplicate",
        5: "duplicate",
        6: "label-only",
        7: "wrong-cockpit",
      },
      piRpcSessionLabelByCockpitId: { 1: "Task session", 3: "Stale label", 6: "Investigation" },
      piRpcSessionContextByCockpitId: {
        1: context(1, "rpc-one"),
        2: context(2, "rpc-two"),
        3: context(3, "old-rpc"),
        4: context(4, "duplicate"),
        7: context(8, "wrong-cockpit"),
      },
    },
  };
  const labels = selectMaintenanceSessionLabels(input);
  expect(labels["rpc-one"]).toBe("T1430 — maintenance · Task session · session 1");
  expect(labels["rpc-two"]).toBe("T1430 — maintenance · session 2");
  expect(labels["label-only"]).toBe("Investigation · session 6");
  expect(labels.reused).toBeUndefined();
  expect(labels.duplicate).toBeUndefined();
  expect(labels["wrong-cockpit"]).toBeUndefined();
  expect(labels["retired"]).toBeUndefined();
  expect(selectMaintenanceSessionLabels(input)).toBe(labels);
});
