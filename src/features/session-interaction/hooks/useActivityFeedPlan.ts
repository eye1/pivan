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
  sentQuestionnaires?: ReadonlySet<string>;
}

export function useActivityFeedPlan(
  { activityLog, isRunning, hideThinking, sentQuestionnaires }: ActivityFeedInput,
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
        sentQuestionnaires,
      ),
    [activityLog, isRunning, hideThinking, sentQuestionnaires, suppliedPlan],
  );
}
