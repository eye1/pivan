import type { AppDispatch } from "../../../store/store";
import { runHarnessGitCleanup } from "../commands";

export function requestHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  _options: { bypassCooldown?: boolean } = {},
): void {
  void dispatch(runHarnessGitCleanup({ reasonPath }));
}
