import { useCallback } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppDispatch } from "../../../store/hooks";
import { openFile } from "../../editor/commands";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { inspectCockpitAiTool } from "../../../store/thunks/cockpitAiInspectionThunks";
import { cockpitDiffSelected } from "../../../store/slices/sessionsSlice";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { formatError } from "../../../lib/format";
import { normalizePath } from "../../../parsers/path-helpers";
import { resolveMarkdownLinkTarget } from "../../editor/domain/markdownLinks";
import type { CockpitDiffSelection } from "../../../shared/cockpitFacts";

export function useCockpitCommands({
  livePiRpcSessionId,
  liveCockpitSessionId,
  inspectionSessionPath,
  inspectionActivityGeneration,
}: {
  livePiRpcSessionId: string | null;
  liveCockpitSessionId: number | null;
  inspectionSessionPath: string | null;
  inspectionActivityGeneration: number;
}) {
  const dispatch = useAppDispatch();
  const handleInspectTool = useCallback(
    (toolId: string) => {
      if (!livePiRpcSessionId) return;
      // Reject a gesture from an obsolete render, including a reused RPC session.
      dispatch((dispatch, getState) => {
        const state = getState();
        if (selectLivePiRpcSessionId(state) !== livePiRpcSessionId) return;
        const session = state.piRpc.sessions[livePiRpcSessionId];
        if (
          !session ||
          (session.activeSessionPath ?? null) !== inspectionSessionPath ||
          (session.activityGeneration ?? 0) !== inspectionActivityGeneration
        )
          return;
        dispatch(
          inspectCockpitAiTool({
            sessionId: livePiRpcSessionId,
            sessionPath: inspectionSessionPath,
            toolId,
          }),
        );
      });
    },
    [dispatch, livePiRpcSessionId, inspectionSessionPath, inspectionActivityGeneration],
  );
  const handleReadFileOpen = useCallback(
    (path: string) => {
      dispatch((dispatch, getState) => {
        const workspaceRoot = getState().workspace.summary?.root;
        const root = workspaceRoot ? normalizePath(workspaceRoot) : null;
        const candidate = normalizePath(path.startsWith("/") ? path : `${root ?? ""}/${path}`);
        // Lexical routing expresses inspection intent only. Native preview admission
        // still resolves the target and configured roots canonically on every read.
        const inWorkspace = root && (candidate === root || candidate.startsWith(`${root}/`));
        void dispatch(openFile({ path, source: inWorkspace ? "project" : "task-cockpit" }));
      });
    },
    [dispatch],
  );

  const handleMarkdownLinkClick = useCallback(
    async (tabPath: string, href: string | undefined) => {
      const target = resolveMarkdownLinkTarget(tabPath, href);

      if (target.type === "external") {
        try {
          await openUrl(target.href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${target.href}`)));
        }
        return;
      }

      if (target.type === "unsupported") {
        dispatch(workspaceErrorSet(`Unsupported markdown link protocol: ${target.href}`));
        return;
      }

      if (target.type === "ignore") return;

      try {
        await dispatch(
          openFile({
            path: target.path,
            source: tabPath.endsWith("/__pi_rpc_activity__.md") ? "project" : "task-artifact",
          }),
        ).unwrap();
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch],
  );

  function selectDiff(selection: CockpitDiffSelection | null) {
    if (liveCockpitSessionId !== null) {
      dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection }));
    }
  }

  return {
    handleInspectTool,
    handleReadFileOpen,
    handleMarkdownLinkClick,
    selectDiff,
  };
}
