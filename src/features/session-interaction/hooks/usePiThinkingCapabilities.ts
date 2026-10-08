import { useCallback, useEffect, useRef } from "react";
import { useAppDispatch } from "../../../store/hooks";
import { piRpcGetAvailableThinkingLevels } from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import {
  thinkingCapabilitiesRequested,
  thinkingCapabilitiesReceived,
  thinkingCapabilitiesUnavailable,
} from "../state/piRpcSlice";

/** Correlated capability loading; Redux also rejects model/connection/ABA changes. */
export function usePiThinkingCapabilities(sessionId: string) {
  const dispatch = useAppDispatch();
  const generation = useRef(0);
  useEffect(() => {
    const lifetime = generation;
    return () => {
      lifetime.current++;
    };
  }, [sessionId]);
  return useCallback(
    (model: string | null) => {
      const requestId = ++generation.current;
      dispatch(thinkingCapabilitiesRequested({ sessionId, model, requestId }));
      void piRpcGetAvailableThinkingLevels(sessionId)
        .then((result) => {
          if (requestId !== generation.current) return;
          dispatch(
            thinkingCapabilitiesReceived({ sessionId, model, requestId, levels: result.levels }),
          );
        })
        .catch((error: unknown) => {
          if (requestId !== generation.current) return;
          dispatch(
            thinkingCapabilitiesUnavailable({
              sessionId,
              model,
              requestId,
              warning: formatError(error, "load available thinking levels"),
            }),
          );
        });
    },
    [dispatch, sessionId],
  );
}
