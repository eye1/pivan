import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import type { NewPiSessionModeDialogStart } from "../ui/NewPiSessionModeDialog";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { MultiRepoGitStatus } from "../../../shared/git";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";
import {
  buildEpicAssistantPiSessionLabel,
  buildEpicAssistantPiSessionName,
} from "../../../lib/newPiSessionModes";
import { buildWorkspaceEpicAssistantPrompt } from "../prompts/epicAssistantPrompt";
import { buildEpicPiRpcShellContext } from "../../../lib/piRpcShellContext";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../../monitoring/prompts/localHarnessCheckRepairPrompt";
import type { HarnessDivergenceIndicatorView } from "../../../shared/git";
import { useAppDispatch } from "../../../store/hooks";
import { startGuidedCreateTaskSession } from "../../../store/thunks/guidedTaskCreationThunks";
import { userTabActivated } from "../../editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
} from "../../../store/slices/uiPrefsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { openResumeSessionPaths } from "../domain/resumeAvailability";

type OpenPiSession = PiSessionShellContextValue["openPiSession"];
type OrdinaryPiSessionOptions = NonNullable<Parameters<OpenPiSession>[0]>;

export type EditorPiSessionLaunchActionsInput = {
  workspaceRoot: string;
  allReposGitStatus: MultiRepoGitStatus | null;
  harnessDivergenceIndicator: HarnessDivergenceIndicatorView;
  workspaceCiMonitorRecord: WorkspaceCiMonitorRecord | null | undefined;
  ciMonitorInFlight: boolean;
  ciMonitorLastSweepAt: string | null | undefined;
  ciMonitorLastError: string | null | undefined;
  hideKanbanBoard: () => void;
  openPiSession: OpenPiSession;
  tabs: PiSessionShellContextValue["tabs"];
};

// Keep persistent dialog actions out of the launch hook's catalog-bearing scope.
function useDialogVisibilityAction(setVisible: (visible: boolean) => void, visible: boolean) {
  return useCallback(() => setVisible(visible), [setVisible, visible]);
}

export function useEditorPiSessionLaunchActions({
  workspaceRoot,
  allReposGitStatus,
  harnessDivergenceIndicator,
  workspaceCiMonitorRecord,
  ciMonitorInFlight,
  ciMonitorLastSweepAt,
  ciMonitorLastError,
  hideKanbanBoard,
  openPiSession,
  tabs,
}: EditorPiSessionLaunchActionsInput) {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const currentTabs = useRef(tabs);
  useEffect(() => {
    currentTabs.current = tabs;
  }, [tabs]);
  const [showManualPiSession, setShowManualPiSession] = useState(false);
  const [showHarnessSyncRepairSession, setShowHarnessSyncRepairSession] = useState(false);
  const [showLocalHarnessCheckRepairSession, setShowLocalHarnessCheckRepairSession] =
    useState(false);

  const startOrdinaryPiSession = useCallback(
    (options: OrdinaryPiSessionOptions = {}) => {
      hideKanbanBoard();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      openPiSession({ showCockpit: true, ...options });
    },
    [dispatch, hideKanbanBoard, openPiSession],
  );

  const requestNewPiSession = useDialogVisibilityAction(setShowManualPiSession, true);
  const cancelNewPiSession = useDialogVisibilityAction(setShowManualPiSession, false);
  const requestHarnessSyncRepairSession = useDialogVisibilityAction(
    setShowHarnessSyncRepairSession,
    true,
  );
  const cancelHarnessSyncRepairSession = useDialogVisibilityAction(
    setShowHarnessSyncRepairSession,
    false,
  );
  const requestLocalHarnessCheckRepairSession = useDialogVisibilityAction(
    setShowLocalHarnessCheckRepairSession,
    true,
  );
  const cancelLocalHarnessCheckRepairSession = useDialogVisibilityAction(
    setShowLocalHarnessCheckRepairSession,
    false,
  );

  const startManualPiSession = useCallback(
    async ({
      mode,
      overrides,
      implementationOverrides,
      epic,
      guidedCreateTaskIntake,
      resumeSession,
    }: NewPiSessionModeDialogStart) => {
      if (mode === "create-task") {
        if (!guidedCreateTaskIntake) throw new Error("Create task intake is missing.");
        await dispatch(
          startGuidedCreateTaskSession({
            intake: guidedCreateTaskIntake,
            sessionOverrides: overrides,
            implementationOverrides,
          }),
        ).unwrap();
        setShowManualPiSession(false);
        hideKanbanBoard();
        return;
      }

      if (mode === "resume") {
        if (!resumeSession?.path.trim()) throw new Error("Choose a session to resume.");
        if (
          openResumeSessionPaths(currentTabs.current, store.getState().piRpc.sessions).has(
            resumeSession.path,
          )
        ) {
          throw new Error("This session is already open. Choose another session to resume.");
        }
        setShowManualPiSession(false);
        startOrdinaryPiSession({ resumeSession });
        return;
      }

      const initialPrompt =
        mode === "epic-assistant" && epic
          ? await buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot })
          : undefined;

      setShowManualPiSession(false);
      if (mode === "epic-assistant" && epic && initialPrompt) {
        startOrdinaryPiSession({
          overrides,
          label: buildEpicAssistantPiSessionLabel(),
          sessionName: buildEpicAssistantPiSessionName(),
          initialPrompt,
          shellContext: buildEpicPiRpcShellContext(epic),
          launchIdentity: { role: "epic", epicId: epic.id },
        });
        return;
      }
      startOrdinaryPiSession({ overrides });
    },
    [dispatch, hideKanbanBoard, startOrdinaryPiSession, store, workspaceRoot],
  );

  const startHarnessSyncRepairPiSession = useCallback(
    async (overrides?: PiSessionOverrides) => {
      let prompt: string;
      try {
        prompt = await buildWorkspaceHarnessSyncRepairPrompt({
          workspaceRoot,
          statuses: allReposGitStatus,
          indicator: harnessDivergenceIndicator,
        });
      } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      setShowHarnessSyncRepairSession(false);
      startOrdinaryPiSession({
        overrides,
        label: "Harness sync repair",
        sessionName: "Harness sync repair",
        initialPrompt: prompt,
      });
    },
    [allReposGitStatus, harnessDivergenceIndicator, startOrdinaryPiSession, workspaceRoot],
  );

  const startLocalHarnessCheckRepairPiSession = useCallback(
    async (overrides?: PiSessionOverrides) => {
      let prompt: string;
      try {
        prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
          workspaceRoot,
          record: workspaceCiMonitorRecord,
          sweepInFlight: ciMonitorInFlight,
          lastSweepAt: ciMonitorLastSweepAt,
          lastError: ciMonitorLastError,
        });
      } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      setShowLocalHarnessCheckRepairSession(false);
      startOrdinaryPiSession({
        overrides,
        label: "Local Check repair",
        sessionName: "Local Check repair",
        initialPrompt: prompt,
      });
    },
    [
      ciMonitorInFlight,
      ciMonitorLastError,
      ciMonitorLastSweepAt,
      startOrdinaryPiSession,
      workspaceCiMonitorRecord,
      workspaceRoot,
    ],
  );

  return {
    newSessionDialog: {
      open: showManualPiSession,
      request: requestNewPiSession,
      cancel: cancelNewPiSession,
      start: startManualPiSession,
    },
    harnessSyncRepairDialog: {
      open: showHarnessSyncRepairSession,
      request: requestHarnessSyncRepairSession,
      cancel: cancelHarnessSyncRepairSession,
      start: startHarnessSyncRepairPiSession,
    },
    localCheckRepairDialog: {
      open: showLocalHarnessCheckRepairSession,
      request: requestLocalHarnessCheckRepairSession,
      cancel: cancelLocalHarnessCheckRepairSession,
      start: startLocalHarnessCheckRepairPiSession,
    },
  };
}
