import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { piRpcSetSessionThinkingLevel } from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import { sessionDiagnostic } from "../state/piRpcSlice";
import { selectPiThinkingCapabilitiesForSession } from "../state/piRpcSelectors";
import { ThinkingLevelPickerModal } from "./ThinkingLevelPickerModal";

/** User intent gates visibility; runtime facts constrain choices, never open the picker. */
export function SessionThinkingPicker({
  sessionId,
  target,
  isActive,
  onClose,
}: {
  sessionId: string;
  target: { sessionId: string; model: string | null } | null;
  isActive: boolean;
  onClose: () => void;
}) {
  const dispatch = useAppDispatch();
  const session = useAppSelector((state) => state.piRpc.sessions[sessionId]);
  const capabilities = useAppSelector((state) =>
    selectPiThinkingCapabilitiesForSession(state, sessionId),
  );
  const model = session?.currentModel ?? null;
  if (
    !target ||
    target.sessionId !== sessionId ||
    target.model !== model ||
    !isActive ||
    !session?.isConnected ||
    session.isRestoringSession
  )
    return null;
  const ready = capabilities?.status === "ready" && capabilities.model === model;
  return (
    <ThinkingLevelPickerModal
      title="Session thinking level"
      levels={ready ? capabilities.levels : []}
      unavailableMessage={
        capabilities?.status === "loading"
          ? "Loading supported thinking levels…"
          : (capabilities?.warning ?? "Thinking capabilities unavailable for this model.")
      }
      onSelectLevel={(level) => {
        if (!ready || !capabilities.levels.includes(level)) return;
        void piRpcSetSessionThinkingLevel(sessionId, level).catch((error: unknown) => {
          dispatch(
            sessionDiagnostic({
              sessionId,
              message: formatError(error, "change session thinking"),
            }),
          );
        });
      }}
      onClose={onClose}
    />
  );
}
