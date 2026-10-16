import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import { buildArtifactBackupSetupPrompt } from "../prompts/artifactBackupSetupPrompt";

type Launch = (
  options: NonNullable<Parameters<PiSessionShellContextValue["openPiSession"]>[0]>,
) => void;

// Root/generation/revision are identity, not mutable diagnostic sequence numbers.
function identity(state: RootState) {
  const root = state.workspace.summary?.root ?? null;
  const projection = state.uiPrefs.artifactBackup;
  const snapshot = projection.root === root ? projection.snapshot : null;
  return JSON.stringify([
    root,
    snapshot?.generation ?? null,
    snapshot?.preference?.revision ?? null,
    projection.root === root && projection.applying,
  ]);
}

type HelpLease = { identity: string; valid: boolean; pending: boolean };

// Persistent request/cancel and subscription cleanup have a separate lexical
// scope from catalog-bearing launch callbacks (the existing T1239 boundary).
function useHelpLease(leaseRef: { current: HelpLease | null }) {
  const store = useStore<RootState>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const unsubscribe = store.subscribe(() => {
      if (leaseRef.current && leaseRef.current.identity !== identity(store.getState())) {
        leaseRef.current.valid = false;
      }
    });
    return () => {
      unsubscribe();
      leaseRef.current = null;
    };
  }, [leaseRef, store]);
  const request = useCallback(() => {
    if (leaseRef.current) return;
    leaseRef.current = { identity: identity(store.getState()), valid: true, pending: false };
    setOpen(true);
  }, [leaseRef, store]);
  const cancel = useCallback(() => {
    leaseRef.current = null;
    setOpen(false);
  }, [leaseRef]);
  return { open, request, cancel, setOpen, store };
}

export function useArtifactBackupHelpSession(launch: Launch) {
  const lease = useRef<HelpLease | null>(null);
  const { open, request, cancel, setOpen, store } = useHelpLease(lease);
  const start = useCallback(
    async (overrides?: PiSessionOverrides) => {
      const captured = lease.current;
      if (!captured || captured.pending) return;
      const state = store.getState();
      const root = state.workspace.summary?.root;
      if (!root) throw new Error("Select a workspace before starting backup help.");
      const current = () =>
        lease.current === captured &&
        captured.valid &&
        captured.identity === identity(store.getState());
      if (!current())
        throw new Error(
          "Workspace or backup configuration changed. Cancel and reopen backup help.",
        );
      captured.pending = true;
      try {
        const initialPrompt = await buildArtifactBackupSetupPrompt(
          root,
          state.uiPrefs.artifactBackup,
        );
        if (!current()) {
          throw new Error(
            "Workspace or backup configuration changed, or help was cancelled. Reopen backup help.",
          );
        }
        launch({ overrides, label: "Backup setup", sessionName: "Backup setup", initialPrompt });
        lease.current = null;
        setOpen(false);
      } finally {
        captured.pending = false;
      }
    },
    [launch, lease, setOpen, store],
  );
  return { open, request, cancel, start };
}
