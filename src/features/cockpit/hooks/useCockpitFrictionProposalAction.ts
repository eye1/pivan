import { useCallback, useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { isCanonicalTaskDirectory } from "../../../lib/taskIdentity";
import type { ParsedTraceEntry } from "../../../shared/taskArtifacts";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import { findTaskForPath } from "../../workspace/model/project-tree";
import { selectCockpitFriction, selectCockpitTaskPath } from "../state/cockpitSelectors";
import { parseFrictionEntries } from "../domain/friction-parser";
import { buildCockpitFrictionProposalPrompt } from "../model/cockpitFrictionProposalPrompt";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";

export interface CockpitFrictionProposalAction {
  disabledReason: string | null;
  onPropose: (entry: ParsedTraceEntry) => Promise<void> | void;
  confirmation: {
    requestId: number;
    title: string;
    onCancel: () => void;
    onStart: (overrides?: PiSessionOverrides) => Promise<void>;
  } | null;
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
  const frictionPath = useAppSelector((state) => selectCockpitFriction(state).path);
  const hasFriction = useAppSelector((state) => selectCockpitFriction(state).content !== null);
  const sourceSessionId = useAppSelector(selectLivePiRpcSessionId);
  const cockpitId = useAppSelector(selectLiveCockpitSessionId);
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
          : frictionPath !== `${taskPath}/friction.md` || !hasFriction
            ? "Load the source task's friction.md before proposing a ticket."
            : null;
  const [pending, setPending] = useState<{
    generation: number;
    workspaceRoot: string;
    taskPath: string;
    frictionPath: string;
    sourceSessionId: string;
    cockpitId: number;
    rawSessionPath: string | null;
    selected: ParsedTraceEntry;
  } | null>(null);
  const generation = useRef(0);
  const submitting = useRef(false);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const onPropose = useCallback(
    (selected: ParsedTraceEntry) => {
      if (
        disabledReason ||
        !workspaceRoot ||
        !taskPath ||
        !frictionPath ||
        !sourceSessionId ||
        cockpitId === null
      )
        return;
      const current = store.getState();
      const friction = selectCockpitFriction(current);
      const entry = parseFrictionEntries(friction.content)[selected.sourceIndex];
      if (
        current.workspace.summary?.root !== workspaceRoot ||
        selectLiveCockpitSessionId(current) !== cockpitId ||
        selectLivePiRpcSessionId(current) !== sourceSessionId ||
        !current.harness.piRpcSessionIds.includes(cockpitId) ||
        !current.piRpc.sessions[sourceSessionId] ||
        selectCockpitTaskPath(current) !== taskPath ||
        friction.path !== frictionPath ||
        (current.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null) !== rawSessionPath ||
        entry?.heading !== `### ${selected.heading}` ||
        entry.body !== selected.body
      ) {
        dispatch(
          workspaceErrorSet(
            "The source friction context changed. Select the current entry and try again.",
          ),
        );
        return;
      }
      if (submitting.current) return;
      generation.current += 1;
      setPending({
        generation: generation.current,
        workspaceRoot,
        taskPath,
        frictionPath,
        sourceSessionId,
        cockpitId,
        rawSessionPath,
        selected,
      });
    },
    [
      disabledReason,
      workspaceRoot,
      taskPath,
      frictionPath,
      sourceSessionId,
      cockpitId,
      store,
      rawSessionPath,
      dispatch,
    ],
  );
  const onCancel = () => {
    generation.current += 1;
    setPending(null);
  };
  const onStart = async (overrides?: PiSessionOverrides) => {
    if (!pending || submitting.current || pending.generation !== generation.current) return;
    submitting.current = true;
    const token = generation.current;
    const currentEntry = () => {
      const current = store.getState();
      const friction = selectCockpitFriction(current);
      const entry = parseFrictionEntries(friction.content)[pending.selected.sourceIndex];
      if (
        !canOpenPiSession ||
        current.workspace.summary?.root !== pending.workspaceRoot ||
        selectLiveCockpitSessionId(current) !== pending.cockpitId ||
        selectLivePiRpcSessionId(current) !== pending.sourceSessionId ||
        !current.harness.piRpcSessionIds.includes(pending.cockpitId) ||
        !current.piRpc.sessions[pending.sourceSessionId] ||
        selectCockpitTaskPath(current) !== pending.taskPath ||
        friction.path !== pending.frictionPath ||
        (current.piRpc.sessions[pending.sourceSessionId]?.activeSessionPath ?? null) !==
          pending.rawSessionPath ||
        !current.workspace.summary ||
        !findTaskForPath(current.workspace.summary, pending.taskPath) ||
        entry?.heading !== `### ${pending.selected.heading}` ||
        entry.body !== pending.selected.body
      )
        throw new Error(
          "The source friction context changed. Cancel and select the current entry again.",
        );
      return entry;
    };
    try {
      currentEntry();
      const template = await readBundledPromptTemplate("cockpit-friction-proposal").catch(() => {
        throw new Error("Unable to load the friction proposal prompt.");
      });
      if (token !== generation.current) return;
      const entry = currentEntry();
      const initialPrompt = buildCockpitFrictionProposalPrompt(template, {
        workspaceRoot: pending.workspaceRoot,
        taskPath: pending.taskPath,
        frictionPath: pending.frictionPath,
        rawSessionPath: pending.rawSessionPath,
        sourceIndex: pending.selected.sourceIndex,
        entry,
      });
      let sessionId;
      try {
        sessionId = openPiSession({
          backgroundStartLabel: "Starting Friction ticket proposal",
          label: "Friction ticket proposal",
          sessionName: "Friction ticket proposal",
          initialPrompt,
          shellContext: null,
          overrides,
        });
      } catch {
        throw new Error("Unable to start a friction ticket-proposal AI session.");
      }
      if (!sessionId) throw new Error("Unable to start a friction ticket-proposal AI session.");
      generation.current += 1;
      setPending(null);
    } catch (error) {
      if (token !== generation.current) return;
      dispatch(workspaceErrorSet((error as Error).message));
      throw error;
    } finally {
      submitting.current = false;
    }
  };
  return {
    disabledReason,
    onPropose,
    confirmation: pending
      ? { requestId: pending.generation, title: "Friction ticket proposal", onCancel, onStart }
      : null,
  };
}
