import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureRecoveryEffectsFence } from "../services/frontendRecovery";
import { reconcileTaskCreatedReceipts } from "../store/thunks/harnessThunks";
import { harnessSlice } from "../store/slices/harnessSlice";
import { createTestStore } from "./factories/store";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const snapshot = {
  capable: true,
  origin: "origin-one",
  acknowledgedSequence: 0,
  diagnostics: [],
  receipts: [
    {
      schemaVersion: 1,
      type: "task-created",
      eventId: "publication-one",
      origin: "origin-one",
      workspaceRoot: "/fixture",
      taskPath: "epics/E0001/T0001-test",
      taskId: "T0001",
      commit: "commit",
      sequence: 1,
      publishedAt: 1,
    },
  ],
};
beforeEach(() => {
  invoke.mockReset().mockImplementation(async (command: string) =>
    command === "pi_rpc_task_created_snapshot"
      ? snapshot
      : [
          {
            eventId: "publication-one",
            taskPath: "epics/E0001/T0001-test",
            workspaceRoot: "/fixture",
          },
        ],
  );
});
describe("read-only pre-reset receipt fence", () => {
  it("reads pending identities without acknowledging, claiming or configuring", async () => {
    expect(await captureRecoveryEffectsFence("survivor")).toEqual({
      publications: ["publication-one"],
      ready: ["publication-one"],
    });
    expect(invoke.mock.calls).toEqual([
      [
        "pi_rpc_task_created_snapshot",
        {
          sessionId: "survivor",
          acknowledgedOrigin: null,
          acknowledgedEventId: null,
          inspectOnly: true,
        },
      ],
      ["pi_rpc_task_ready", { sessionId: "survivor", operation: "pending" }],
    ]);
  });
  it("never assigns, renames, records cost or acknowledges an excluded pre-reset publication", async () => {
    const store = createTestStore();
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 24,
        rpcSessionId: "survivor",
        context: null,
      }),
    );
    await store
      .dispatch(
        reconcileTaskCreatedReceipts({
          sessionId: 24,
          rpcSessionId: "survivor",
          excluded: ["publication-one"],
        }),
      )
      .unwrap();
    expect(invoke.mock.calls).toEqual([
      [
        "pi_rpc_task_created_snapshot",
        {
          sessionId: "survivor",
          acknowledgedOrigin: null,
          acknowledgedEventId: null,
          inspectOnly: false,
        },
      ],
    ]);
    expect(store.getState().harness.piRpcSessionContextByCockpitId[24]).toBeUndefined();
    const delivery = store.getState().sessions.taskCreationByRpcId?.survivor;
    expect(delivery).toMatchObject({ capable: true, status: "awaiting-publication" });
    expect(delivery?.eventId).toBeUndefined();
  });
});
