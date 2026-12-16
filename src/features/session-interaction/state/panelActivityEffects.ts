import { piRpcLoadSessionActivity } from "../../../services/piRpc";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { cockpitAiMessageInspected } from "../../../store/slices/uiPrefsSlice";
import type { AppDispatch } from "../../../store/store";
import { inspectCockpitAiTool } from "../../../store/thunks/cockpitAiInspectionThunks";
import { openMarkdownLink } from "../../editor/commands";
import { activityHydrateRefsRestored } from "./piRpcSlice";

export async function openSessionActivityLink(
  dispatch: AppDispatch,
  workspaceRoot: string | null,
  rawHref: string | undefined,
) {
  return openMarkdownLink(dispatch, {
    basePath: `${workspaceRoot ?? ""}/__pi_rpc_activity__.md`,
    href: rawHref,
    source: "project",
    unsupportedLabel: "Unsupported Pi markdown link protocol",
  });
}

export function createActivityReferenceRefresh() {
  let wasBusy = false;
  return (
    dispatch: AppDispatch,
    sessionId: string,
    path: string | null,
    isActive: boolean,
    isBusy: boolean,
  ) => {
    const settled = wasBusy && !isBusy;
    wasBusy = isBusy;
    if (!isActive || !path || !settled) return;

    let cancelled = false;
    void piRpcLoadSessionActivity(path)
      .then((history) => {
        if (cancelled) return;
        dispatch(
          activityHydrateRefsRestored({
            sessionId,
            entries: history.entries,
            sessionPath: history.sessionPath,
          }),
        );
      })
      .catch((error: unknown) => {
        console.warn("Failed to refresh Pi session activity hydration refs", error);
      });
    return () => {
      cancelled = true;
    };
  };
}

export function inspectLiveSessionActivity(
  dispatch: AppDispatch,
  sessionId: string,
  sessionPath: string | null,
  target: string | AiActivityMessageTarget,
) {
  dispatch((dispatch, getState) => {
    if (selectLivePiRpcSessionId(getState()) !== sessionId) return;
    if (typeof target === "string") {
      dispatch(inspectCockpitAiTool({ sessionId, sessionPath, toolId: target }));
    } else {
      dispatch(cockpitAiMessageInspected({ sessionId, sessionPath, ...target }));
    }
  });
}
