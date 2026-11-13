import { useCallback } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { isCanonicalTaskDirectory } from "../../../lib/taskIdentity";
import type { ParsedTraceEntry } from "../../../shared/taskArtifacts";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import { findTaskForPath } from "../../workspace/model/project-tree";
import { selectCockpitFriction, selectCockpitTaskPath } from "../state/cockpitSelectors";
import { parseFrictionEntries } from "../domain/friction-parser";
import { buildCockpitFrictionProposalPrompt } from "../model/cockpitFrictionProposalPrompt";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";

export interface CockpitFrictionProposalAction {
  disabledReason: string | null;
  onPropose: (entry: ParsedTraceEntry) => Promise<void> | void;
}

export function useCockpitFrictionProposalAction({
  canOpenPiSession,
  openPiSession,
}: Pick<
  PiSessionShellContextValue,
  "canOpenPiSession" | "openPiSession"
>): CockpitFrictionProposalAction {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const taskPath = useAppSelector(selectCockpitTaskPath);
  const friction = useAppSelector(selectCockpitFriction);
  const sourceSessionId = useAppSelector(selectLivePiRpcSessionId);
  const rawSessionPath = useAppSelector((state) =>
    sourceSessionId ? (state.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null) : null,
  );
  const hasSourceTask = useAppSelector((state) =>
    Boolean(
      taskPath && state.workspace.summary && findTaskForPath(state.workspace.summary, taskPath),
    ),
  );
  const disabledReason =
    !canOpenPiSession || !workspaceRoot
      ? "Load a workspace before opening a ticket-proposal session."
      : !sourceSessionId
        ? "Select a live AI source session before proposing a ticket."
        : !hasSourceTask ||
            !taskPath ||
            !isCanonicalTaskDirectory(taskPath.split("/").pop() ?? "") ||
            !taskPath.startsWith(`${workspaceRoot}/epics/`)
          ? "A current source task in the selected workspace is required."
          : friction.path !== `${taskPath}/friction.md` || friction.content === null
            ? "Load the source task's friction.md before proposing a ticket."
            : null;

  const onPropose = useCallback(
    async (selected: ParsedTraceEntry) => {
      if (disabledReason || !workspaceRoot || !taskPath || !friction.path) return;
      let template;
      try {
        template = await readWorkspacePromptTemplate("cockpit-friction-proposal");
      } catch {
        dispatch(workspaceErrorSet("Unable to load the friction proposal prompt."));
        return;
      }
      // Reject a retained card/handler after refresh or source switching. Snapshot before launch navigates.
      const current = store.getState();
      const currentFriction = selectCockpitFriction(current);
      if (
        current.workspace.summary?.root !== workspaceRoot ||
        selectLivePiRpcSessionId(current) !== sourceSessionId ||
        selectCockpitTaskPath(current) !== taskPath ||
        currentFriction.path !== friction.path ||
        currentFriction.content !== friction.content ||
        (sourceSessionId
          ? (current.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null)
          : null) !== rawSessionPath
      ) {
        dispatch(
          workspaceErrorSet(
            "The source friction context changed. Select the current entry and try again.",
          ),
        );
        return;
      }
      const entry = parseFrictionEntries(currentFriction.content)[selected.sourceIndex];
      const task =
        current.workspace.summary && findTaskForPath(current.workspace.summary, taskPath)?.task;
      if (
        !task ||
        !entry ||
        entry.heading !== `### ${selected.heading}` ||
        entry.body !== selected.body
      ) {
        dispatch(
          workspaceErrorSet(
            "The selected friction entry is no longer available. Refresh and select it again.",
          ),
        );
        return;
      }
      const initialPrompt = buildCockpitFrictionProposalPrompt(template, {
        workspaceRoot,
        taskPath,
        frictionPath: friction.path,
        rawSessionPath,
        sourceIndex: selected.sourceIndex,
        entry,
      });
      try {
        const sessionId = openPiSession({
          showCockpit: true,
          label: "Friction ticket proposal",
          sessionName: "Friction ticket proposal",
          initialPrompt,
          // Source identity is evidence, not a claim to its active task worker.
          shellContext: null,
        });
        if (!sessionId)
          dispatch(workspaceErrorSet("Unable to start a friction ticket-proposal AI session."));
      } catch {
        dispatch(workspaceErrorSet("Unable to start a friction ticket-proposal AI session."));
      }
    },
    [
      disabledReason,
      dispatch,
      friction,
      openPiSession,
      rawSessionPath,
      sourceSessionId,
      store,
      taskPath,
      workspaceRoot,
    ],
  );

  return { disabledReason, onPropose };
}
