import { useMemo } from "react";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../domain/piRpcActivityFeedPlan";

interface ActivityFeedInput {
  activityLog: PiRpcActivityEntry[];
  isRunning: boolean;
  hideThinking?: boolean;
}

export function useActivityFeedPlan(
  { activityLog, isRunning, hideThinking }: ActivityFeedInput,
  suppliedPlan?: ReturnType<typeof buildActivityFeedPresentationPlan>,
) {
  return useMemo(
    () =>
      suppliedPlan ??
      buildActivityFeedPresentationPlan(
        activityLog,
        buildActivityFeedRenderPlan(activityLog),
        isRunning,
        hideThinking,
      ),
    [activityLog, isRunning, hideThinking, suppliedPlan],
  );
}
