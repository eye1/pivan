import { useContext, useLayoutEffect, useRef, useState } from "react";
import { PiSessionShellContext } from "../../session-launch/hooks/usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { buildStorageCleanupPrompt } from "../model/storageCleanupPrompt";

export const STORAGE_CLEANUP_TITLE = "Clean up storage";
const STALE_WORKSPACE = "The workspace changed. Cancel and reopen storage cleanup to try again.";
const UNAVAILABLE = "AI sessions are unavailable in this workspace.";

export function useStorageCleanupAction() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  const { canOpenPiSession, openPiSession } = useContext(PiSessionShellContext) ?? {};
  const shell = useRef({ canOpenPiSession, openPiSession });
  useLayoutEffect(() => {
    shell.current = { canOpenPiSession, openPiSession };
  }, [canOpenPiSession, openPiSession]);

  const [pending, setPending] = useState<{ workspaceRoot: string; id: number } | null>(null);
  const generation = useRef(0);
  const submitting = useRef(false);
  useLayoutEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const disabledReason = !workspaceRoot
    ? "Load a workspace before opening storage cleanup."
    : !canOpenPiSession
      ? UNAVAILABLE
      : null;

  function request() {
    if (disabledReason || !workspaceRoot || pending || submitting.current) return;
    if (store.getState().workspace.summary?.root !== workspaceRoot) {
      dispatch(workspaceErrorSet(STALE_WORKSPACE));
      return;
    }
    generation.current += 1;
    setPending({ workspaceRoot, id: generation.current });
  }

  function dismiss() {
    generation.current += 1;
    submitting.current = false;
    setPending(null);
  }

  async function start(overrides?: PiSessionOverrides) {
    if (!pending || pending.id !== generation.current || submitting.current) return;
    submitting.current = true;
    const currentWorkspace = () => {
      const { summary, storageUsage } = store.getState().workspace;
      if (!summary || summary.root !== pending.workspaceRoot) throw new Error(STALE_WORKSPACE);
      if (!shell.current.canOpenPiSession || !shell.current.openPiSession)
        throw new Error(UNAVAILABLE);
      return { summary, storageUsage, open: shell.current.openPiSession };
    };
    try {
      currentWorkspace();
      const template = await readBundledPromptTemplate("storage-cleanup").catch(() => {
        throw new Error("Unable to load the storage cleanup prompt.");
      });
      if (pending.id !== generation.current) return;
      const { summary, storageUsage, open } = currentWorkspace();
      const initialPrompt = buildStorageCleanupPrompt(template, {
        workspaceRoot: summary.root,
        repositoriesRoot: summary.repositoriesRoot,
        snapshot: storageUsage?.snapshot ?? null,
        storageError: Boolean(storageUsage?.error),
      });
      if (
        !open({
          showCockpit: true,
          label: STORAGE_CLEANUP_TITLE,
          sessionName: STORAGE_CLEANUP_TITLE,
          initialPrompt,
          shellContext: null,
          defaultGroup: "repairCleanup",
          overrides,
        })
      )
        throw new Error("Unable to start a storage cleanup session.");
      dismiss();
    } catch (error) {
      if (pending.id !== generation.current) return;
      dispatch(workspaceErrorSet(error instanceof Error ? error.message : String(error)));
      throw error;
    } finally {
      if (pending.id === generation.current) submitting.current = false;
    }
  }

  return {
    disabledReason,
    request,
    confirmation: pending ? { id: pending.id, dismiss, start } : null,
  };
}
