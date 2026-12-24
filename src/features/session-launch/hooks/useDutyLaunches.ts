import { useEffect, useRef } from "react";
import { formatError } from "../../../lib/format";
import {
  listenDutyLaunchRequested,
  reportDutyLaunchFailed,
  takeDutyLaunches,
  type DutyLaunch,
} from "../../../services/duty";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { buildDutySessionPrompt } from "../prompts/dutySessionPrompt";
import { usePiSessionShell } from "./usePiSessionShell";

export function useDutyLaunches(enabled: boolean) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const { openPiSession } = usePiSessionShell();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const openRef = useRef(openPiSession);
  const launching = useRef(new Set<string>());

  useEffect(() => {
    openRef.current = openPiSession;
  }, [openPiSession]);

  useEffect(() => {
    if (!enabled || !workspaceRoot) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const warn = (epicId: string, reason: string) =>
      dispatch(
        notificationPush({
          id: `duty-launch-${epicId}`,
          type: "warning",
          message: `Duty session for ${epicId} did not start: ${reason}`,
        }),
      );
    const fail = (epicId: string, reason: string) => {
      warn(epicId, reason);
      void reportDutyLaunchFailed(workspaceRoot, epicId).catch(() => undefined);
    };
    const launch = async ({ epicId, select }: DutyLaunch) => {
      const epic = store.getState().workspace.summary?.epics.find((entry) => entry.id === epicId);
      if (!epic) return fail(epicId, "the epic is not in the workspace.");
      const initialPrompt = await buildDutySessionPrompt(epic, workspaceRoot);
      if (disposed) return;
      const label = `Duty · ${epic.id} · ${epic.slug}`;
      const accepted = await new Promise<boolean | null>((resolve) => {
        const tab = openRef.current({
          label,
          sessionName: label,
          initialPrompt,
          launchIdentity: { role: "duty", epicId },
          shellContext: { epicId, epicPath: epic.path },
          ...(select
            ? { showCockpit: true }
            : { backgroundStartLabel: `Starting duty session for ${epicId}` }),
          onInitialPromptResult: resolve,
        });
        if (!tab) resolve(null);
      });
      if (accepted === null) fail(epicId, "AI sessions are unavailable.");
      else if (!accepted) fail(epicId, "open its tab for the reason.");
    };
    const drain = async () => {
      for (const request of await takeDutyLaunches(workspaceRoot)) {
        const key = `${workspaceRoot}/${request.epicId}`;
        if (disposed || launching.current.has(key)) continue;
        launching.current.add(key);
        void launch(request)
          .catch((error: unknown) => fail(request.epicId, formatError(error, "prepare it")))
          .finally(() => launching.current.delete(key));
      }
    };
    const drainBestEffort = () =>
      void drain().catch((error: unknown) =>
        console.warn(formatError(error, "read duty requests")),
      );

    void listenDutyLaunchRequested(drainBestEffort)
      .then((remove) => {
        if (disposed) return remove();
        unlisten = remove;
        drainBestEffort();
      })
      .catch((error: unknown) => console.warn(formatError(error, "watch duty requests")));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [dispatch, enabled, store, workspaceRoot]);
}
