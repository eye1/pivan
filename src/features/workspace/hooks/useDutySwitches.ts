import { useContext, useEffect, useState } from "react";
import { formatError } from "../../../lib/format";
import {
  listenDutyChanged,
  readDutyEpics,
  setDutySwitch,
  startDutyNow,
} from "../../../services/duty";
import { useAppSelector } from "../../../store/hooks";
import { PiSessionSelectionContext } from "../../session-launch/hooks/usePiSessionShell";

export interface DutySwitches {
  isOn(epicId: string): boolean;
  note(epicId: string): string | null;
  toggle(epicId: string): void;
  startNow(epicId: string): void;
}

export function useDutySwitches(): DutySwitches {
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const selectPiSession = useContext(PiSessionSelectionContext);
  const [view, setView] = useState<{ root: string; epics: string[] } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!workspaceRoot) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let version = 0;
    const refresh = async () => {
      const current = ++version;
      try {
        const epics = await readDutyEpics(workspaceRoot);
        if (!disposed && current === version) setView({ root: workspaceRoot, epics });
      } catch (error) {
        console.warn(formatError(error, "read Duty switches"));
      }
    };
    void listenDutyChanged(() => void refresh())
      .then((remove) => {
        if (disposed) return remove();
        unlisten = remove;
        void refresh();
      })
      .catch((error: unknown) => console.warn(formatError(error, "watch Duty switches")));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [workspaceRoot]);

  const epics = view && view.root === workspaceRoot ? view.epics : [];
  const say = (epicId: string, note: string) =>
    setNotes((current) => ({ ...current, [epicId]: note }));

  return {
    isOn: (epicId) => epics.includes(epicId),
    note: (epicId) => notes[epicId] || null,
    toggle(epicId) {
      if (!workspaceRoot) return;
      say(epicId, "");
      void setDutySwitch(workspaceRoot, epicId, !epics.includes(epicId))
        .then((next) => setView({ root: workspaceRoot, epics: next }))
        .catch((error: unknown) => say(epicId, formatError(error, "change Duty")));
    },
    startNow(epicId) {
      if (!workspaceRoot) return;
      say(epicId, "");
      void startDutyNow(workspaceRoot, epicId)
        .then((result) => {
          if (result.status === "live") selectPiSession?.(result.sessionId);
          if (result.status === "no-work") say(epicId, "Nothing to do");
          if (result.status === "starting") say(epicId, "Already starting");
        })
        .catch((error: unknown) => say(epicId, formatError(error, "start Duty")));
    },
  };
}
