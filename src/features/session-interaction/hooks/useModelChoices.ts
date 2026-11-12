import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyClaudeCodeSubscription } from "../../../store/thunks/claudeCodeSubscriptionThunks";
import { modelChoices } from "../adapters/modelChoices";

/** Future-process choices only; current workers keep their own RPC catalog. */
export function useModelChoices() {
  const root = useAppSelector((state) => state.workspace.summary?.root ?? "");
  const integrationState = useAppSelector((state) => state.uiPrefs.claudeCode);
  const integration = integrationState.value;
  const dispatch = useAppDispatch();
  useEffect(() => {
    // Read the saved native choice/cached presence, not the CLI. The real-state
    // check coalesces independent fieldsets without superseding another owner.
    dispatch((dispatch, getState) => {
      const context = getState().uiPrefs.claudeCode;
      if (!context.value && !context.applying && !context.error)
        void dispatch(applyClaudeCodeSubscription({ kind: "read" }));
    });
  }, [dispatch]);
  const key = JSON.stringify([root, integration?.revision ?? 0, integration?.enabled ?? false]);
  const enabled = integration?.enabled ?? false;
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [key]);
  const subscribe = useCallback(
    (listener: () => void) => modelChoices.subscribe(key, enabled, listener, root),
    [key, enabled, root],
  );
  const read = useCallback(() => modelChoices.read(key), [key]);
  const whenReady = useCallback(
    () => modelChoices.whenReady(key, enabled, lifetime.current!.signal, root),
    [key, enabled, root],
  );
  const prepared = useSyncExternalStore(subscribe, read);
  return {
    ...prepared,
    loading: prepared.loading || integrationState.applying,
    warning: integrationState.error
      ? [prepared.warning, "Claude Code setting unavailable; verify it in App Settings."]
          .filter(Boolean)
          .join(" ")
      : prepared.warning,
    refresh: modelChoices.refresh,
    whenReady,
  };
}
