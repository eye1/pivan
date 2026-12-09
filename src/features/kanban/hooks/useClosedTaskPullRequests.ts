import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { collectPullRequestStateRequests } from "../model/prDeliveryFeedback";
import {
  checkRecordedPullRequest,
  selectPullRequestStateChecks,
} from "../state/pullRequestStateSlice";

const MAX_IN_FLIGHT = 4;

export function useClosedTaskPullRequests(enabled: boolean) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state) => state.workspace.summary);
  const checks = useAppSelector(selectPullRequestStateChecks);
  useEffect(() => {
    if (!enabled || !workspace) return;
    const active = Object.values(checks).filter((check) => check?.status === "pending").length;
    const slots = MAX_IN_FLIGHT - active;
    if (slots <= 0) return;
    const requests = collectPullRequestStateRequests(workspace, Date.now());
    for (const request of requests.filter(({ key }) => !checks[key]).slice(0, slots)) {
      void dispatch(checkRecordedPullRequest(request));
    }
  }, [enabled, workspace, checks, dispatch]);
}
