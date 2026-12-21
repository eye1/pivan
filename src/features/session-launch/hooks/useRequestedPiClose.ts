import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { listenPiCloseRequested, type PiCloseRequest } from "../../../services/piRpcCloseRequests";
import { formatError } from "../../../lib/format";

export type RequestedPiClose = PiCloseRequest & { hasComposerInput: () => boolean };

export function useRequestedPiClose(close: (request: RequestedPiClose) => Promise<void>) {
  const closeRef = useRef(close);
  const checks = useRef(new Map<string, () => boolean>());
  useLayoutEffect(() => {
    closeRef.current = close;
  }, [close]);

  const register = useCallback((sessionId: string, check: () => boolean) => {
    checks.current.set(sessionId, check);
    return () => {
      if (checks.current.get(sessionId) === check) checks.current.delete(sessionId);
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisten = listenPiCloseRequested((request) => {
      if (disposed) return;
      void closeRef
        .current({
          ...request,
          hasComposerInput: () => disposed || (checks.current.get(request.sessionId)?.() ?? true),
        })
        .catch((error: unknown) => console.warn(formatError(error, "close helper session")));
    });
    void unlisten.catch((error: unknown) =>
      console.warn(formatError(error, "listen for helper close")),
    );
    return () => {
      disposed = true;
      void unlisten.then(
        (remove) => remove(),
        () => {},
      );
    };
  }, []);

  return register;
}
