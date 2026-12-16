import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { setupNative } from "../features/onboarding/adapters/setupNative";
import {
  createSetupWorkflow,
  type SetupOutcome,
} from "../features/onboarding/application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../features/onboarding/domain/workspaceActionGate";
import { makeWorkspaceSummary } from "./factories/workspace";
import {
  makeCloneReviewPlan,
  makeSetupState,
  makeSetupValidation,
} from "./factories/workspaceSetup";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("preserves onboarding review/confirm payloads through the real capability adapter", async () => {
  const targetPath = "/fixture with spaces/workspace";
  const remote = "https://host/team/workspace.git";
  const plan = makeCloneReviewPlan({
    targetPath,
    remote,
    parentPath: "/fixture with spaces",
    command: ["git", "clone", remote, targetPath],
  });
  const workspace = makeWorkspaceSummary({ root: targetPath });
  const validation = makeSetupValidation({ path: targetPath, markers: [] });
  const setupState = makeSetupState({ hasWorkspace: true, workspaceRoot: targetPath, validation });
  const native = vi.mocked(invoke);
  native
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ targetPath, selected: true, validation, workspace })
    .mockResolvedValueOnce(setupState);
  const observe = vi.fn<(outcome: SetupOutcome) => void>();
  const workflow = createSetupWorkflow(setupNative, observe);
  const action = {
    gate: evaluateWorkspaceActionGate({ checks: [], setupLog: [] }, false),
    onStart: vi.fn(),
    onConnected: vi.fn(),
  };
  await workflow.prepareClone(targetPath, remote, action);
  const outcome = observe.mock.lastCall?.[0];
  expect(outcome?.kind).toBe("cloneReviewed");
  await workflow.confirmClone(outcome?.kind === "cloneReviewed" ? outcome.review : null, action);
  expect(action.onConnected).toHaveBeenCalledExactlyOnceWith({
    kind: "connected",
    summary: workspace,
    setupState,
  });
  expect(native.mock.calls).toEqual([
    ["prepare_workspace_clone", { targetPath, remote }],
    ["clone_workspace", { targetPath, remote, confirmed: true }],
    ["get_workspace_setup_state"],
  ]);
});
