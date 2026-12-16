import { useCallback } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import type { ParsedTraceEntry } from "../../../shared/taskArtifacts";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import {
  frictionProposalDisabledReason,
  hasFrictionProposalOrigin,
  matchFrictionProposalEntry,
  type FrictionProposalOrigin,
} from "../domain/cockpitLaunchOrigins";
import { selectFrictionProposalFacts } from "../state/cockpitLaunchSelectors";
import { selectCockpitFriction } from "../state/cockpitSelectors";
import { buildCockpitFrictionProposalPrompt } from "../model/cockpitFrictionProposalPrompt";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import { useCockpitSessionConfirmation } from "./useCockpitSessionConfirmation";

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

const title = "Friction ticket proposal";
const messages = {
  stale: "The source friction context changed. Cancel and select the current entry again.",
  template: "Unable to load the friction proposal prompt.",
  launch: "Unable to start a friction ticket-proposal AI session.",
};

export function useCockpitFrictionProposalAction({
  canOpenPiSession,
  openPiSession,
}: Pick<
  PiSessionShellContextValue,
  "canOpenPiSession" | "openPiSession"
>): CockpitFrictionProposalAction {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const origin = useAppSelector(selectFrictionProposalFacts);
  const disabledReason = frictionProposalDisabledReason(canOpenPiSession, origin);
  const { pending, request, cancel, start } = useCockpitSessionConfirmation<{
    origin: FrictionProposalOrigin;
    selected: ParsedTraceEntry;
  }>();
  const onPropose = useCallback(
    (selected: ParsedTraceEntry) => {
      if (disabledReason || !hasFrictionProposalOrigin(origin)) return;
      const state = store.getState();
      const current = selectFrictionProposalFacts(state);
      if (
        !matchFrictionProposalEntry(origin, selected, current, selectCockpitFriction(state).content)
      ) {
        dispatch(
          workspaceErrorSet(
            "The source friction context changed. Select the current entry and try again.",
          ),
        );
        return;
      }
      request({ origin, selected });
    },
    [disabledReason, origin, store, dispatch, request],
  );
  const onStart = (overrides?: PiSessionOverrides) =>
    start({
      messages,
      readCurrentOrigin: ({ origin, selected }) => {
        const state = store.getState();
        const current = selectFrictionProposalFacts(state);
        return canOpenPiSession && current.hasSourceTask
          ? matchFrictionProposalEntry(
              origin,
              selected,
              current,
              selectCockpitFriction(state).content,
            )
          : null;
      },
      readTemplate: () => readBundledPromptTemplate("cockpit-friction-proposal"),
      buildPrompt: (template, { origin, selected }, entry) =>
        buildCockpitFrictionProposalPrompt(template, {
          ...origin,
          sourceIndex: selected.sourceIndex,
          entry,
        }),
      openSession: (initialPrompt) =>
        openPiSession({
          backgroundStartLabel: "Starting Friction ticket proposal",
          label: title,
          sessionName: title,
          initialPrompt,
          shellContext: null,
          overrides,
        }),
    });
  return {
    disabledReason,
    onPropose,
    confirmation: pending
      ? { requestId: pending.generation, title, onCancel: cancel, onStart }
      : null,
  };
}
