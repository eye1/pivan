import { openUrl } from "@tauri-apps/plugin-opener";
import { formatError } from "../../../lib/format";
import { piRpcLoadSessionActivity } from "../../../services/piRpc";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { cockpitAiMessageInspected, workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import type { AppDispatch } from "../../../store/store";
import { inspectCockpitAiTool } from "../../../store/thunks/cockpitAiInspectionThunks";
import { openFile } from "../../editor/commands";
import { resolveMarkdownLinkTarget } from "../../editor/domain/markdownLinks";
import { activityHydrateRefsRestored } from "./piRpcSlice";

export async function openSessionActivityLink(
  dispatch: AppDispatch,
  workspaceRoot: string | null,
  rawHref: string | undefined,
) {
  const target = resolveMarkdownLinkTarget(
    `${workspaceRoot ?? ""}/__pi_rpc_activity__.md`,
    rawHref,
  );
  if (target.type === "external") {
    try {
      await openUrl(target.href);
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, `open URL ${target.href}`)));
    }
  } else if (target.type === "unsupported") {
    dispatch(workspaceErrorSet(`Unsupported Pi markdown link protocol: ${target.href}`));
  } else if (target.type === "workspace") {
    try {
      await dispatch(openFile({ path: target.path, source: "project" })).unwrap();
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, `open link ${rawHref}`)));
    }
  }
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
