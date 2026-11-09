import { describe, expect, it } from "vitest";
import {
  ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
  createRemoteCiIdleSnapshot,
  remoteCiWorkspaceKey,
} from "../features/monitoring/domain/remoteCiMonitorPolicy";
import { makePivanWorkspaceWithTasks } from "./factories/index";

describe("protected-branch monitor lifetime policy", () => {
  it("requests three-minute start spacing for the selected workspace even without task requests", () => {
    expect(ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS).toBe(180_000);
    const workspace = makePivanWorkspaceWithTasks([]);
    expect(remoteCiWorkspaceKey(workspace)).toBe(workspace.root);
    expect(remoteCiWorkspaceKey({ ...workspace, epics: [] })).toBe(workspace.root);
    expect(remoteCiWorkspaceKey(null)).toBe("");
  });
  it("never turns absent observations into passed CI", () => {
    expect(createRemoteCiIdleSnapshot("/ws", "now")).toMatchObject({
      workspaceRoot: "/ws",
      checkedAt: "now",
      state: "unknown",
      raw: null,
    });
  });
});
