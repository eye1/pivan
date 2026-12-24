import { useEffect, useMemo, useState } from "react";
import { subscribeFileWatcher, type NativeFileWatchPayload } from "../../../services/fileWatcher";
import {
  readWorkspaceDirectory,
  readWorkspaceFile,
  workspaceDirectoryMissing,
} from "../../../services/workspace";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { userEpicBriefSelected } from "../../../store/slices/uiPrefsSlice";
import { briefAccessesInDirectory, chooseEpicBrief } from "../domain/epicBrief";
import { epicFolderForSession } from "../domain/epicTrace";

type EpicSessionInputs = Omit<Parameters<typeof epicFolderForSession>[0], "liveCockpitSessionId">;

type DirectorySnapshot = {
  directory: string;
  files: ReadonlySet<string> | null;
  error: string | null;
};

function useBriefDirectory(root: string | null, directory: string | null) {
  const [snapshot, setSnapshot] = useState<DirectorySnapshot>();
  useEffect(() => {
    if (!root || !directory) return;
    const path = directory;
    const workspaceRoot = root;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let reading = false;
    let dirty = false;
    async function refresh() {
      dirty = true;
      if (reading || disposed) return;
      reading = true;
      while (dirty && !disposed) {
        dirty = false;
        let files: Set<string> | null = null;
        let error = null;
        try {
          const entries = await readWorkspaceDirectory(path, true);
          files = new Set(entries.filter((entry) => entry.isFile).map((entry) => entry.path));
        } catch (cause) {
          try {
            if (await workspaceDirectoryMissing(workspaceRoot, path)) files = new Set();
            else error = String(cause);
          } catch (observationError) {
            error = String(observationError);
          }
        }
        if (!disposed && !dirty) {
          setSnapshot((previous) => ({
            directory: path,
            files: files ?? (previous?.directory === path ? previous.files : null),
            error,
          }));
        }
      }
      reading = false;
    }
    function changed(event: NativeFileWatchPayload) {
      if (
        event.path === path ||
        path.startsWith(`${event.path}/`) ||
        event.path.startsWith(`${path}/`)
      )
        void refresh();
    }
    void subscribeFileWatcher({
      fileChanged: changed,
      directoryChanged: changed,
      gitMetadataChanged: () => {},
    })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch((cause: unknown) => console.warn("Could not observe epic brief files", cause))
      .finally(() => void refresh());
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [root, directory]);
  return snapshot?.directory === directory ? snapshot : undefined;
}

function useBriefText(path: string | null, directorySnapshot: DirectorySnapshot | undefined) {
  const [result, setResult] = useState<{
    path: string;
    content: string | null;
    error: string | null;
  }>();
  useEffect(() => {
    if (!path) return;
    let current = true;
    void readWorkspaceFile(path).then(
      (content) => {
        if (current) setResult({ path, content, error: null });
      },
      (cause: unknown) => {
        if (current) setResult({ path, content: null, error: String(cause) });
      },
    );
    return () => {
      current = false;
    };
  }, [path, directorySnapshot]);
  return path && result?.path === path ? result : null;
}

export function useCockpitEpicBrief(root: string | null, inputs: EpicSessionInputs) {
  const dispatch = useAppDispatch();
  const cockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const rpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const accesses = useAppSelector((state) => {
    const session = rpcSessionId ? state.piRpc.sessions[rpcSessionId] : undefined;
    return session?.isConnected ? session.briefAccesses : undefined;
  });
  const active = useAppSelector(
    (state) =>
      state.uiPrefs.activeCockpitRailPanel === "brief" &&
      rpcSessionId !== null &&
      state.uiPrefs.epicBriefPanelOwner === rpcSessionId,
  );
  const picked = useAppSelector((state) => {
    const choice =
      cockpitSessionId === null ? undefined : state.uiPrefs.epicBriefBySession[cockpitSessionId];
    return choice && choice.rpcSessionId === rpcSessionId ? choice.path : undefined;
  });
  const epic = epicFolderForSession({ ...inputs, liveCockpitSessionId: cockpitSessionId });
  const directory = epic && root && epic.startsWith(`${root}/epics/`) ? `${epic}/briefs` : null;
  const candidates = useMemo(
    () => (directory && accesses ? briefAccessesInDirectory(accesses, directory) : []),
    [accesses, directory],
  );
  const snapshot = useBriefDirectory(root, candidates.length ? directory : null);
  const available = candidates.filter(({ path }) => snapshot?.files?.has(path));
  const [shown, setShown] = useState<{ sessionId: string; path: string } | null>(null);
  const missing = Boolean(
    active &&
    shown &&
    shown.sessionId === rpcSessionId &&
    candidates.some(({ path }) => path === shown.path) &&
    snapshot?.files &&
    !snapshot.files.has(shown.path),
  );
  const path = missing && shown ? shown.path : chooseEpicBrief(available, picked);
  if (active && path && rpcSessionId) {
    if (shown?.path !== path || shown.sessionId !== rpcSessionId)
      setShown({ sessionId: rpcSessionId, path });
  } else if (shown) {
    setShown(null);
  }
  const text = useBriefText(active && !missing && !snapshot?.error ? path : null, snapshot);
  return {
    rpcSessionId,
    active,
    path,
    missing,
    options: available.map((entry) => entry.path),
    content: text?.content ?? null,
    error: snapshot?.error ?? text?.error ?? null,
    select: (next: string) => {
      if (
        cockpitSessionId !== null &&
        rpcSessionId &&
        available.some((entry) => entry.path === next)
      ) {
        dispatch(userEpicBriefSelected({ cockpitSessionId, rpcSessionId, path: next }));
        setShown({ sessionId: rpcSessionId, path: next });
      }
    },
  };
}
