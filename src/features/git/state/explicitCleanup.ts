import type { AppDispatch } from "../../../store/store";
import { runHarnessGitCleanup } from "../commands";

export function requestHarnessGitCleanup(dispatch: AppDispatch, reasonPath: string): void {
  void dispatch(runHarnessGitCleanup({ reasonPath }));
}
