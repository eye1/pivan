import { useEffect } from "react";
import { onDevBridgeCommand, reportDevBridgeResult } from "../../../services/devBridgeEvents";
import { formatError } from "../../../lib/format";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

// The subscription needs current command ports. Creating it in the provider's
// render scope also makes those catalog-bearing ports reachable from unrelated,
// persistent presentation callbacks through their shared lexical environment.
export function usePiSessionShellBridge({
  closePiSession,
  effectiveActivePiSessionId,
  openPiSession,
}: Pick<
  PiSessionShellContextValue,
  "closePiSession" | "effectiveActivePiSessionId" | "openPiSession"
>) {
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      if (command.type === "open-pi-session") {
        const sessionId = openPiSession({ showCockpit: true });
        void reportDevBridgeResult(command.requestId, { ok: true, sessionId });
        return;
      }
      if (command.type === "close-pi-session") {
        const targetSessionId = command.sessionId ?? effectiveActivePiSessionId;
        if (!targetSessionId) {
          const error = "close-pi-session requires an active AI session or sessionId";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        void closePiSession(targetSessionId)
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
        const targetSessionId = command.sessionId ?? effectiveActivePiSessionId;
        if (!targetSessionId || !command.text?.trim()) {
          const error = "send-pi-input requires an active AI session and text";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        window.dispatchEvent(
          new CustomEvent("pivan-dev-bridge-send-pi-input", {
            detail: { sessionId: targetSessionId, text: command.text },
          }),
        );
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
  }, [closePiSession, effectiveActivePiSessionId, openPiSession]);
}
