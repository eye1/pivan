import type { WorkspaceGitBackgroundSnapshot } from "../../shared/gitBackground";
import { nativeBackgroundReceived } from "../../features/git/state/gitSlice";
import type { AppDispatch } from "../../store/store";

export function gitBackgroundFixture(
  overrides: Partial<WorkspaceGitBackgroundSnapshot> = {},
): WorkspaceGitBackgroundSnapshot {
  return {
    workspaceRoot: "/ws",
    generation: 1,
    sequence: 1,
    enabled: true,
    running: false,
    lastAttemptAt: null,
    refreshOpportunity: 0,
    outcome: null,
    ...overrides,
  };
}

export function receiveGitBackgroundFixture(
  dispatch: AppDispatch,
  overrides?: Partial<WorkspaceGitBackgroundSnapshot>,
) {
  dispatch(nativeBackgroundReceived(gitBackgroundFixture(overrides)));
}
