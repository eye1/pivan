import { useEffect, useId } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyToolBoundaryGuard } from "../state/toolBoundaryGuardThunks";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

const HELP =
  "Tool-boundary guard: blocks and warns on broad and macOS privacy-root tool accesses in this session. Changes apply to this session’s next tool call. Turning off removes this guard’s blocks and warnings and may trigger macOS privacy prompts; other policies and permissions remain unchanged. Starts enabled on every start or resume; not saved.";

export function SessionToolBoundaryGuard({
  sessionId,
  cockpitSessionId,
}: {
  sessionId: string;
  cockpitSessionId: number;
}) {
  const dispatch = useAppDispatch();
  const helpId = useId();
  const isConnected = useAppSelector(
    (state) =>
      state.piRpc.sessions[sessionId]?.isConnected === true &&
      state.piRpc.sessions[sessionId]?.status !== "connecting",
  );
  const generation = useAppSelector(
    (state) => state.piRpc.sessions[sessionId]?.connectionGeneration,
  );
  const guard = useAppSelector((state) => state.piRpc.sessions[sessionId]?.toolBoundaryGuard);
  const mapped = useAppSelector(
    (state) => state.harness.piRpcSessionIdByCockpitId[cockpitSessionId] === sessionId,
  );
  const connected = isConnected && mapped;
  useEffect(() => {
    if (connected && guard?.enabled == null && !guard?.error)
      void dispatch(applyToolBoundaryGuard(sessionId, cockpitSessionId));
  }, [dispatch, sessionId, cockpitSessionId, connected, generation, guard?.enabled, guard?.error]);
  const busy = guard?.applying === true;
  return (
    <div className="session-tool-boundary-guard">
      <span id={helpId} className="session-tool-boundary-guard-help">
        {HELP}
      </span>
      <CopyableStatusTooltip
        hint="Next-call guard; turning off may cause macOS privacy prompts."
        tooltip={HELP}
      >
        <button
          className="session-state-control"
          type="button"
          aria-label="Tool-boundary guard"
          aria-describedby={helpId}
          aria-busy={busy}
          aria-pressed={guard?.enabled ?? undefined}
          aria-disabled={!connected || busy || guard?.enabled == null}
          onClick={() => {
            if (connected && !busy && guard?.enabled != null)
              void dispatch(applyToolBoundaryGuard(sessionId, cockpitSessionId, !guard.enabled));
          }}
        >
          Tool-boundary guard{" "}
          <span aria-hidden="true">{guard?.enabled == null ? "?" : guard.enabled ? "✓" : "○"}</span>
        </button>
      </CopyableStatusTooltip>
      {guard?.error && (
        <div role="alert" className="session-tool-boundary-guard-error">
          <span>{guard.error}</span>
          <button
            type="button"
            disabled={!connected || busy}
            onClick={() =>
              void dispatch(applyToolBoundaryGuard(sessionId, cockpitSessionId, guard.desired))
            }
          >
            Retry guard update
          </button>
        </div>
      )}
    </div>
  );
}
