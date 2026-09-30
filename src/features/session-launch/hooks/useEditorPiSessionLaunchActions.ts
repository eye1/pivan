import { useCallback, useState } from "react";
import type { NewPiSessionModeDialogStart } from "../ui/NewPiSessionModeDialog";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { MultiRepoGitStatus } from "../../../shared/git";
import type { TaskSummary } from "../../../types";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import {
  buildEpicAssistantPiSessionLabel,
  buildEpicAssistantPiSessionName,
} from "../../../lib/newPiSessionModes";
import { buildWorkspaceEpicAssistantPrompt } from "../prompts/epicAssistantPrompt";
import { buildEpicPiRpcShellContext } from "../../../lib/piRpcShellContext";
import { buildRemoteCiRepairPrompt } from "../../monitoring/prompts/remoteCiRepairPrompt";
import { buildProposedTaskApprovalPrompt } from "../../../shared/taskCreation";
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
};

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
}: EditorPiSessionLaunchActionsInput) {
  const dispatch = useAppDispatch();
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

  const requestNewPiSession = useCallback(() => {
    setShowManualPiSession(true);
  }, []);

  const cancelNewPiSession = useCallback(() => {
    setShowManualPiSession(false);
  }, []);

  const requestHarnessSyncRepairSession = useCallback(() => {
    setShowHarnessSyncRepairSession(true);
  }, []);

  const cancelHarnessSyncRepairSession = useCallback(() => {
    setShowHarnessSyncRepairSession(false);
  }, []);

  const requestLocalHarnessCheckRepairSession = useCallback(() => {
    setShowLocalHarnessCheckRepairSession(true);
  }, []);

  const cancelLocalHarnessCheckRepairSession = useCallback(() => {
    setShowLocalHarnessCheckRepairSession(false);
  }, []);

  const startManualPiSession = useCallback(
    async ({
      mode,
      overrides,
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
          }),
        ).unwrap();
        setShowManualPiSession(false);
        hideKanbanBoard();
        return;
      }

      if (mode === "resume") {
        if (!resumeSession?.path.trim()) throw new Error("Choose a session to resume.");
        setShowManualPiSession(false);
        startOrdinaryPiSession({ overrides, resumeSession });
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
          label: buildEpicAssistantPiSessionLabel(epic),
          sessionName: buildEpicAssistantPiSessionName(epic),
          initialPrompt,
          shellContext: buildEpicPiRpcShellContext(epic),
        });
        return;
      }
      startOrdinaryPiSession({ overrides });
    },
    [dispatch, hideKanbanBoard, startOrdinaryPiSession, workspaceRoot],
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

  const startRemoteCiRepairPiSession = useCallback(
    async (task: TaskSummary, request: KanbanRemoteCiRequest) => {
      const prompt = await buildRemoteCiRepairPrompt({
        workspaceRoot,
        task,
        request,
        run:
          task.kanban?.remoteCi?.runHistory
            .filter((item) => item.requestIds.includes(request.requestId))
            .slice(-1)[0] ?? null,
      });
      startOrdinaryPiSession({
        label: `Remote CI repair · ${task.id}`,
        sessionName: `Remote CI repair · ${task.id}`,
        initialPrompt: prompt,
      });
    },
    [startOrdinaryPiSession, workspaceRoot],
  );

  const startProposedTaskApprovalPiSession = useCallback(
    (task: TaskSummary) => {
      const prompt = buildProposedTaskApprovalPrompt({
        workspace: { root: workspaceRoot },
        task,
      });
      const epicFolder = task.path.match(/\/epics\/([^/]+)\//)?.[1] ?? null;
      const epicId = epicFolder?.match(/^(E\d+)/)?.[1] ?? null;
      startOrdinaryPiSession({
        label: `Review proposal · ${task.id}`,
        sessionName: `Review proposal · ${task.id}`,
        initialPrompt: prompt,
        shellContext: {
          epicId,
          epicPath: epicFolder ? `${workspaceRoot}/epics/${epicFolder}` : null,
          taskPath: task.path,
        },
      });
    },
    [startOrdinaryPiSession, workspaceRoot],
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
    startRemoteCiRepair: startRemoteCiRepairPiSession,
    startProposedTaskApproval: startProposedTaskApprovalPiSession,
  };
}
