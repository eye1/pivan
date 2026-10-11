import { useCallback } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppDispatch } from "../../../store/hooks";
import { openFile } from "../../editor/commands";
import { cockpitAiToolInspected, workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { cockpitDiffSelected } from "../../../store/slices/sessionsSlice";
import { gitDiffPathSelected } from "../../git/state/gitSlice";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { formatError } from "../../../lib/format";
import { normalizePath } from "../../../parsers/path-helpers";
import { resolveMarkdownLinkTarget } from "../../editor/domain/markdownLinks";
import { piRpcHydrateActivityEntry } from "../../../services/piRpc";
import {
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationFailed,
} from "../../session-interaction/state/piRpcSlice";
import { loadDiff } from "../../git/commands";
import type { CockpitDiffSelection } from "../../../shared/cockpitFacts";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { GitChangedFile } from "../../../shared/git";
import type { OpenTab } from "../../../shared/editorTabs";

export function useCockpitCommands({
  livePiRpcSessionId,
  liveCockpitSessionId,
  inspectionSessionPath,
  piRpcActivityLog,
  visibleTabs,
}: {
  livePiRpcSessionId: string | null;
  liveCockpitSessionId: number | null;
  inspectionSessionPath: string | null;
  piRpcActivityLog: PiRpcActivityEntry[];
  visibleTabs: OpenTab[];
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
        if (!session || (session.activeSessionPath ?? null) !== inspectionSessionPath) return;
        dispatch(
          cockpitAiToolInspected({
            sessionId: livePiRpcSessionId,
            sessionPath: inspectionSessionPath,
            toolId,
          }),
        );
      });
    },
    [dispatch, livePiRpcSessionId, inspectionSessionPath],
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
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch],
  );

  const hydrateCompactActivityEntry = useCallback(
    (compactId: string) => {
      if (!livePiRpcSessionId) return;
      const compactEntry = piRpcActivityLog.find(
        (entry) => entry.type === "compact" && entry.id === compactId,
      );
      if (!compactEntry || compactEntry.type !== "compact" || !compactEntry.hydrateRef) return;
      dispatch(compactHydrationStarted({ sessionId: livePiRpcSessionId, compactId }));
      void piRpcHydrateActivityEntry(compactEntry.hydrateRef, compactEntry.originalType)
        .then(({ entry }) => {
          dispatch(compactHydrationSucceeded({ sessionId: livePiRpcSessionId, compactId, entry }));
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          dispatch(
            compactHydrationFailed({ sessionId: livePiRpcSessionId, compactId, error: message }),
          );
        });
    },
    [dispatch, livePiRpcSessionId, piRpcActivityLog],
  );

  function selectDiff(selection: CockpitDiffSelection | null) {
    if (liveCockpitSessionId !== null) {
      dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection, source: "user" }));
    }
  }

  function openGitDiff(file: GitChangedFile) {
    dispatch(gitDiffPathSelected(file.path));
    void dispatch(loadDiff({ path: file.path, openTabs: visibleTabs }));
  }

  return {
    handleInspectTool,
    handleReadFileOpen,
    handleMarkdownLinkClick,
    hydrateCompactActivityEntry,
    selectDiff,
    openGitDiff,
  };
}
