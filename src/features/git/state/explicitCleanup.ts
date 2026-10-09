import type { AppDispatch } from "../../../store/store";
import { runHarnessGitCleanup } from "../commands";

/** Explicit UI request; no timer, queue or cooldown. Legacy bypass option is
 * retained for existing caller compatibility, not automatic scheduling. */
export function requestHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  _options: { bypassCooldown?: boolean } = {},
): void {
  void dispatch(runHarnessGitCleanup({ reasonPath }));
}
