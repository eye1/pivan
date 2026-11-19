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
type RepairDialogLifetime = {
  current: { generation: number; mounted: boolean; workspaceRoot?: string };
};

function useRepairDialogLifetime(): RepairDialogLifetime {
  const lifetime = useRef({ generation: 0, mounted: true });
  useEffect(() => {
    const current = lifetime.current;
    current.mounted = true;
    return () => {
      current.mounted = false;
      current.generation += 1;
    };
  }, []);
  return lifetime;
}

function useDialogVisibilityAction(
  setVisible: (visible: boolean) => void,
  visible: boolean,
  lifetimeRef?: RepairDialogLifetime,
  workspaceRoot?: string,
) {
  return useCallback(() => {
    if (lifetimeRef) {
      lifetimeRef.current.generation += 1;
      if (visible) lifetimeRef.current.workspaceRoot = workspaceRoot;
    }
    setVisible(visible);
  }, [setVisible, visible, lifetimeRef, workspaceRoot]);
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

  const harnessRepairLifetime = useRepairDialogLifetime();
  const localRepairLifetime = useRepairDialogLifetime();
  const requestNewPiSession = useDialogVisibilityAction(setShowManualPiSession, true);
  const cancelNewPiSession = useDialogVisibilityAction(setShowManualPiSession, false);
  const requestHarnessSyncRepairSession = useDialogVisibilityAction(
    setShowHarnessSyncRepairSession,
    true,
    harnessRepairLifetime,
    workspaceRoot,
  );
  const cancelHarnessSyncRepairSession = useDialogVisibilityAction(
    setShowHarnessSyncRepairSession,
    false,
    harnessRepairLifetime,
  );
  const requestLocalHarnessCheckRepairSession = useDialogVisibilityAction(
    setShowLocalHarnessCheckRepairSession,
    true,
    localRepairLifetime,
    workspaceRoot,
  );
  const cancelLocalHarnessCheckRepairSession = useDialogVisibilityAction(
    setShowLocalHarnessCheckRepairSession,
    false,
    localRepairLifetime,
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
      const generation = harnessRepairLifetime.current.generation;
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
      if (
        !harnessRepairLifetime.current.mounted ||
        generation !== harnessRepairLifetime.current.generation
      )
        return;
      if (
        harnessRepairLifetime.current.workspaceRoot !== workspaceRoot ||
        store.getState().workspace.summary?.root !== workspaceRoot
      )
        throw new Error("The repair workspace changed. Cancel and open repair again.");
      setShowHarnessSyncRepairSession(false);
      startOrdinaryPiSession({
        overrides,
        label: "Harness sync repair",
        sessionName: "Harness sync repair",
        initialPrompt: prompt,
      });
    },
    [
      allReposGitStatus,
      harnessDivergenceIndicator,
      startOrdinaryPiSession,
      workspaceRoot,
      store,
      harnessRepairLifetime,
    ],
  );

  const startLocalHarnessCheckRepairPiSession = useCallback(
    async (overrides?: PiSessionOverrides) => {
      const generation = localRepairLifetime.current.generation;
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
      if (
        !localRepairLifetime.current.mounted ||
        generation !== localRepairLifetime.current.generation
      )
        return;
      if (
        localRepairLifetime.current.workspaceRoot !== workspaceRoot ||
        store.getState().workspace.summary?.root !== workspaceRoot
      )
        throw new Error("The repair workspace changed. Cancel and open repair again.");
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
      store,
      localRepairLifetime,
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
