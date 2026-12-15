import { useEffect, useLayoutEffect, useRef } from "react";
import { onDevBridgeCommand, reportDevBridgeResult } from "../../../services/devBridgeEvents";
import { formatError } from "../../../lib/format";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

type ShellBridgePorts = Pick<PiSessionShellContextValue, "closePiSession" | "openPiSession">;

export function usePiSessionShellBridge({
  closePiSession,
  effectiveActivePiSessionId,
  openPiSession,
}: ShellBridgePorts & {
  effectiveActivePiSessionId: string | null;
}) {
  const portsRef = useRef<ShellBridgePorts>({ closePiSession, openPiSession });
  const activeSessionIdRef = useRef(effectiveActivePiSessionId);

  useLayoutEffect(() => {
    portsRef.current = { closePiSession, openPiSession };
  }, [closePiSession, openPiSession]);

  useLayoutEffect(() => {
    activeSessionIdRef.current = effectiveActivePiSessionId;
  }, [effectiveActivePiSessionId]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      if (command.type === "open-pi-session") {
        const sessionId = portsRef.current.openPiSession({ showCockpit: true });
        if (sessionId) activeSessionIdRef.current = sessionId;
        void reportDevBridgeResult(command.requestId, { ok: true, sessionId });
        return;
      }
      if (command.type === "close-pi-session") {
        const targetSessionId = command.sessionId ?? activeSessionIdRef.current;
        if (!targetSessionId) {
          const error = "close-pi-session requires an active AI session or sessionId";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        void portsRef.current
          .closePiSession(targetSessionId)
          .then(() => {
            void reportDevBridgeResult(command.requestId, { ok: true, sessionId: targetSessionId });
          })
          .catch((error: unknown) => {
            void reportDevBridgeResult(command.requestId, {
              ok: false,
              error: formatError(error, "close AI session"),
            });
          });
        return;
      }
      if (command.type === "send-pi-input") {
        const targetSessionId = command.sessionId ?? activeSessionIdRef.current;
        if (!targetSessionId || !command.text?.trim()) {
          const error = "send-pi-input requires an active AI session and text";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        const accepted = !window.dispatchEvent(
          new CustomEvent("pivan-dev-bridge-send-pi-input", {
            cancelable: true,
            detail: { sessionId: targetSessionId, text: command.text },
          }),
        );
        if (!accepted) {
          const error = `send-pi-input was not sent: AI session ${targetSessionId} has no ready composer; retry once the session is ready`;
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, {
            ok: false,
            error,
            sessionId: targetSessionId,
          });
          return;
        }
        void reportDevBridgeResult(command.requestId, {
          ok: true,
          sessionId: targetSessionId,
          textLength: command.text.length,
        });
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}
