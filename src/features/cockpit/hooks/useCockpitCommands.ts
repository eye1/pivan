import { useCallback } from "react";
import { useAppDispatch } from "../../../store/hooks";
import { openFile, openMarkdownLink } from "../../editor/commands";
import { inspectCockpitAiTool } from "../../../store/thunks/cockpitAiInspectionThunks";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { normalizePath } from "../../../parsers/path-helpers";

export function useCockpitCommands({
  livePiRpcSessionId,
  inspectionSessionPath,
  inspectionActivityGeneration,
}: {
  livePiRpcSessionId: string | null;
  inspectionSessionPath: string | null;
  inspectionActivityGeneration: number;
}) {
  const dispatch = useAppDispatch();
  const handleInspectTool = useCallback(
    (toolId: string) => {
      if (!livePiRpcSessionId) return;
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
        const inWorkspace = root && (candidate === root || candidate.startsWith(`${root}/`));
        void dispatch(openFile({ path, source: inWorkspace ? "project" : "task-cockpit" }));
      });
    },
    [dispatch],
  );

  const handleMarkdownLinkClick = useCallback(
    (tabPath: string, href: string | undefined) =>
      void openMarkdownLink(dispatch, {
        basePath: tabPath,
        href,
        source: tabPath.endsWith("/__pi_rpc_activity__.md") ? "project" : "task-artifact",
        unsupportedLabel: "Unsupported markdown link protocol",
      }),
    [dispatch],
  );

  return {
    handleInspectTool,
    handleReadFileOpen,
    handleMarkdownLinkClick,
  };
}
