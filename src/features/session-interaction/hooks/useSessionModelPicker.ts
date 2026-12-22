import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { piRpcReadSessionModels } from "../../../services/piRpc";
import { useAppSelector } from "../../../store/hooks";
import { createSessionModelPicker } from "../application/sessionModelPicker";
import { modelChoices } from "../adapters/modelChoices";

export function useSessionModelPicker(sessionId: string) {
  const connection = useAppSelector((state) => {
    const session = state.piRpc.sessions[sessionId];
    return session?.isConnected ? (session.connectionGeneration ?? 0) : null;
  });
  const picker = useMemo(
    () =>
      createSessionModelPicker({
        read: (reload, signal) =>
          connection === null
            ? Promise.reject(new Error("Session disconnected."))
            : piRpcReadSessionModels(sessionId, reload, signal),
        revision: modelChoices.refreshRevision,
        refreshAll: modelChoices.refresh,
      }),
    [connection, sessionId],
  );
  useLayoutEffect(() => picker.dispose, [picker]);
  const view = useSyncExternalStore(picker.subscribe, picker.read);
  return { picker, view };
}
