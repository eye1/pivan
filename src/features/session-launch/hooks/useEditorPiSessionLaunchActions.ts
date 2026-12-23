import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import type { NewPiSessionModeDialogStart } from "../ui/NewPiSessionModeDialog";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { MultiRepoGitStatus } from "../../../shared/git";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";
import {
  launchManualSession,
  launchRepairSession,
  type RepairDialogSnapshot,
} from "../application/editorSessionLaunch";
import { buildWorkspaceEpicAssistantPrompt } from "../prompts/epicAssistantPrompt";
import { buildEpicPiRpcShellContext } from "../../../lib/piRpcShellContext";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../prompts/harnessSyncRepairPrompt";
import { buildWorkspaceTemplateRepairPrompt } from "../prompts/workspaceTemplateRepair";
import type { TemplateRepairFacts } from "../../../services/workspace";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../../monitoring/prompts/localHarnessCheckRepairPrompt";
import type { HarnessDivergenceIndicatorView } from "../../../shared/git";
import { useAppDispatch } from "../../../store/hooks";
import { startGuidedCreateTaskSession } from "../state/guidedTaskCreationThunks";
import { openResumeSessionPaths } from "../domain/resumeAvailability";
import { useStartOrdinaryPiSession, type OpenPiSession } from "./useStartOrdinaryPiSession";
import { captureSessionLaunchFocus } from "../../editor/state/tabsSlice";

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

type RepairDialogLifetime = {
  current: RepairDialogSnapshot;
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

  const startOrdinaryPiSession = useStartOrdinaryPiSession(openPiSession, hideKanbanBoard);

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
    (input: NewPiSessionModeDialogStart) =>
      launchManualSession(input, {
        startCreateTask: (intake, overrides, implementationOverrides) =>
          dispatch(
            startGuidedCreateTaskSession({
              intake,
              sessionOverrides: overrides,
              implementationOverrides,
            }),
          ).unwrap(),
        isResumeOpen: (path) =>
          openResumeSessionPaths(currentTabs.current, store.getState().piRpc.sessions).has(path),
        captureFocus: () => captureSessionLaunchFocus(dispatch, store.getState),
        buildEpicPrompt: async (epic, assistantTemplate) => {
          if (!assistantTemplate) return buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot });
          const prompt = await buildWorkspaceEpicAssistantPrompt({
            epic,
            workspaceRoot,
            assistantTemplate,
          });
          if (store.getState().workspace.summary?.root !== workspaceRoot) {
            throw new Error("The workspace changed. Reopen New AI Session to choose a template.");
          }
          return prompt;
        },
        close: () => setShowManualPiSession(false),
        startOrdinary: startOrdinaryPiSession,
        startEpic: (epic, options) =>
          startOrdinaryPiSession({
            ...options,
            shellContext: epic ? buildEpicPiRpcShellContext(epic) : undefined,
            launchIdentity: { role: "epic", ...(epic ? { epicId: epic.id } : {}) },
          }),
      }),
    [dispatch, startOrdinaryPiSession, store, workspaceRoot],
  );

  const startHarnessSyncRepairPiSession = useCallback(
    (overrides?: PiSessionOverrides) =>
      launchRepairSession(
        { label: "Harness sync repair", workspaceRoot, overrides },
        {
          readLifetime: () => harnessRepairLifetime.current,
          currentWorkspace: () => store.getState().workspace.summary?.root,
          buildPrompt: () =>
            buildWorkspaceHarnessSyncRepairPrompt({
              workspaceRoot,
              statuses: allReposGitStatus,
              indicator: harnessDivergenceIndicator,
            }),
          close: () => setShowHarnessSyncRepairSession(false),
          start: startOrdinaryPiSession,
        },
      ),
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
    (overrides?: PiSessionOverrides) =>
      launchRepairSession(
        { label: "Local Check repair", workspaceRoot, overrides },
        {
          readLifetime: () => localRepairLifetime.current,
          currentWorkspace: () => store.getState().workspace.summary?.root,
          buildPrompt: () =>
            buildWorkspaceLocalHarnessCheckRepairPrompt({
              workspaceRoot,
              record: workspaceCiMonitorRecord,
              sweepInFlight: ciMonitorInFlight,
              lastSweepAt: ciMonitorLastSweepAt,
              lastError: ciMonitorLastError,
            }),
          close: () => setShowLocalHarnessCheckRepairSession(false),
          start: startOrdinaryPiSession,
        },
      ),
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

  const startTemplateRepair = useCallback(
    (facts: TemplateRepairFacts) =>
      new Promise<boolean>((resolve) => {
        const root = facts.workspaceRoot;
        if (store.getState().workspace.summary?.root !== root) return resolve(false);
        const label = "Workspace template repair";
        const id = startOrdinaryPiSession({
          label,
          initialPrompt: buildWorkspaceTemplateRepairPrompt(facts),
          shellContext: { templateRepairRoot: root },
          onInitialPromptResult: resolve,
        });
        if (!id) resolve(false);
      }),
    [store, startOrdinaryPiSession],
  );

  return {
    startTemplateRepair,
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
