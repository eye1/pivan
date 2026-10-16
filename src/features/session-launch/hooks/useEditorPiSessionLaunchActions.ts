import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { canReviewTaskProposal } from "../../../shared/taskCreation";
import {
  buildProposedTaskReviewPrompt,
  proposalReviewContext,
} from "../prompts/proposedTaskReviewPrompt";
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
import { buildWorkspaceHarnessSyncRepairPrompt } from "../prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../../monitoring/prompts/localHarnessCheckRepairPrompt";
import type { HarnessDivergenceIndicatorView } from "../../../shared/git";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { startGuidedCreateTaskSession } from "../../../store/thunks/guidedTaskCreationThunks";
import { userTabActivated } from "../../editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
} from "../../../store/slices/uiPrefsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { useArtifactBackupHelpSession } from "./useArtifactBackupHelpSession";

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
  selectPiSession: PiSessionShellContextValue["selectPiSession"];
};

type ProposalReviewSession = {
  sessionId: string;
  taskPath: string;
  label: string;
};

// One editor-owned provenance registry, shared by imperative launch guards and reactive readers.
// Tab/status/assignment facts still own liveness; this registry never stores a running Boolean.
function createProposalReviewSessions() {
  let snapshot: ReadonlyMap<string, ProposalReviewSession> = new Map();
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    record: (key: string, session: ProposalReviewSession) => {
      snapshot = new Map(snapshot).set(key, session);
      listeners.forEach((listener) => listener());
    },
  };
}

function findUsableProposalReviewTab(
  review: ProposalReviewSession | undefined,
  tabs: EditorPiSessionLaunchActionsInput["tabs"],
  assignments: RootState["sessions"]["byId"],
) {
  if (!review) return undefined;
  return tabs.find((tab) => {
    const assignedTask =
      tab.cockpitSessionId === null ? null : assignments[tab.cockpitSessionId]?.taskPath;
    return (
      tab.sessionId === review.sessionId &&
      tab.label === review.label &&
      (!assignedTask || assignedTask === review.taskPath) &&
      !["error", "disconnected"].includes(tab.status)
    );
  });
}

// Keep persistent dialog actions out of the launch hook's catalog-bearing scope.
function useDialogVisibilityAction(setVisible: (visible: boolean) => void, visible: boolean) {
  return useCallback(() => setVisible(visible), [setVisible, visible]);
}

function useMountedRef() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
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
  selectPiSession,
}: EditorPiSessionLaunchActionsInput) {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  // Imperative gesture lifetime/identity only; no task state or approval lives here.
  const reviewPending = useRef(new Set<string>());
  const [reviewSessions] = useState(createProposalReviewSessions);
  const reviews = useSyncExternalStore(reviewSessions.subscribe, reviewSessions.getSnapshot);
  const assignments = useAppSelector((state) => state.sessions.byId);
  const currentTabs = useRef(tabs);
  useEffect(() => {
    currentTabs.current = tabs;
  }, [tabs]);
  const openProposalReviewTaskPaths = useMemo(
    () =>
      new Set(
        [...reviews]
          .filter(
            ([key, review]) =>
              key === `${workspaceRoot}\n${review.taskPath}` &&
              findUsableProposalReviewTab(review, tabs, assignments),
          )
          .map(([, review]) => review.taskPath),
      ),
    [assignments, reviews, tabs, workspaceRoot],
  );
  const mounted = useMountedRef();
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

  const backupHelpDialog = useArtifactBackupHelpSession(startOrdinaryPiSession);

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

  const reviewTaskProposal = useCallback(
    async (task: TaskSummary) => {
      proposalReviewContext(workspaceRoot, task);
      const key = `${workspaceRoot}\n${task.path}`;
      if (reviewPending.current.has(key)) return;
      reviewPending.current.add(key);
      try {
        const snapshot = await scanCurrentWorkspace();
        const currentWorkspace = store.getState().workspace.summary;
        const fresh = snapshot.epics
          .flatMap((epic) => epic.tasks)
          .find((item) => item.path === task.path);
        const current = currentWorkspace?.epics
          .flatMap((epic) => epic.tasks)
          .find((item) => item.path === task.path);
        if (!mounted.current) return;
        if (
          snapshot.root !== workspaceRoot ||
          currentWorkspace?.root !== workspaceRoot ||
          !fresh ||
          fresh.id !== task.id ||
          fresh.slug !== task.slug ||
          !current ||
          current.id !== task.id ||
          current.slug !== task.slug ||
          !canReviewTaskProposal(current)
        ) {
          throw new Error("Proposal or workspace changed. Refresh Kanban before reviewing.");
        }
        const shellContext = proposalReviewContext(workspaceRoot, fresh);
        const existing = findUsableProposalReviewTab(
          reviewSessions.getSnapshot().get(key),
          currentTabs.current,
          store.getState().sessions.byId,
        );
        if (existing) {
          hideKanbanBoard();
          selectPiSession(existing.sessionId, { showSession: true });
          return;
        }
        const sessionId = openPiSession({
          showCockpit: true,
          label: `Review proposal · ${task.id}`,
          sessionName: `Review proposal · ${task.id}`,
          initialPrompt: buildProposedTaskReviewPrompt(workspaceRoot, fresh),
          shellContext,
        });
        if (!sessionId) throw new Error("Review session could not be opened.");
        reviewSessions.record(key, {
          sessionId,
          taskPath: task.path,
          label: `Review proposal · ${task.id}`,
        });
        hideKanbanBoard();
        dispatch(sidebarViewChanged("pi-sessions"));
        dispatch(cockpitRailPanelSet("session"));
        dispatch(userCockpitShown());
        dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      } finally {
        reviewPending.current.delete(key);
      }
    },
    [
      dispatch,
      hideKanbanBoard,
      openPiSession,
      reviewSessions,
      selectPiSession,
      store,
      workspaceRoot,
    ],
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
    backupHelpDialog,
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
    reviewTaskProposal,
    openProposalReviewTaskPaths,
  };
}
