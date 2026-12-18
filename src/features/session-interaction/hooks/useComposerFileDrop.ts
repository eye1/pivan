import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import {
  claimChatDrop,
  listenChatDrop,
  releaseChatDrop,
  setChatDropTarget,
  type DroppedChatAttachment,
} from "../../../services/piChatDrop";
import { listenWorkspaceFileDrops } from "../../../services/workspace";

const PREPARING = "Preparing attachments…";

export function useComposerFileDrop({
  inputRef,
  sessionId,
  enabled,
  identity,
  onStage,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  sessionId: string;
  enabled: boolean;
  identity: string;
  onStage: (attachments: DroppedChatAttachment[]) => void;
}) {
  const stage = useEffectEvent(onStage);
  const [status, setStatus] = useState("");
  const pending = useRef<symbol | null>(null);

  useEffect(() => {
    const bar = inputRef.current?.closest<HTMLElement>(".pi-input-bar");
    if (!enabled || !bar || !("__TAURI_INTERNALS__" in window)) return;
    const target = crypto.randomUUID();
    const scope = new AbortController();
    const disposers: (() => void)[] = [];
    let hasPaths = false;
    const hits = ({ x, y }: { x: number; y: number }) => {
      const scale = navigator.userAgent.includes("Macintosh") ? 1 : window.devicePixelRatio || 1;
      return bar.contains(document.elementFromPoint(x / scale, y / scale));
    };
    function retain(dispose: () => void) {
      if (scope.signal.aborted) dispose();
      else disposers.push(dispose);
    }
    function unavailable() {
      if (!scope.signal.aborted) setStatus("File drops are unavailable.");
    }
    void listenWorkspaceFileDrops((event) => {
      if (scope.signal.aborted) return;
      if (event.type === "leave" || event.type === "drop") {
        hasPaths = false;
        bar.removeAttribute("data-chat-drop-active");
        return;
      }
      if (event.type === "enter") hasPaths = event.paths.length > 0;
      bar.toggleAttribute("data-chat-drop-active", hasPaths && hits(event.position));
    }).then(retain, unavailable);
    void listenChatDrop(({ ticket, target: origin, position }) => {
      if (scope.signal.aborted || origin !== target) return;
      bar.removeAttribute("data-chat-drop-active");
      if (!hits(position) || pending.current) return;
      const preparation = Symbol();
      pending.current = preparation;
      setStatus(PREPARING);
      void claimChatDrop(ticket, target).then(
        ({ attachments, refused }) => {
          if (scope.signal.aborted || pending.current !== preparation) {
            void releaseChatDrop(sessionId, attachments).catch(() => undefined);
            return;
          }
          pending.current = null;
          stage(attachments);
          setStatus(refused.join(" · "));
        },
        (error: unknown) => {
          if (scope.signal.aborted || pending.current !== preparation) return;
          pending.current = null;
          setStatus(
            typeof error === "string"
              ? error
              : "Could not prepare this drop. Drop the files again.",
          );
        },
      );
    })
      .then(async (dispose) => {
        retain(dispose);
        if (!scope.signal.aborted) await setChatDropTarget(target, sessionId);
      })
      .catch(unavailable);
    return () => {
      scope.abort();
      pending.current = null;
      setStatus("");
      bar.removeAttribute("data-chat-drop-active");
      disposers.forEach((dispose) => dispose());
      void setChatDropTarget(target).catch(() => undefined);
    };
  }, [enabled, identity, inputRef, sessionId]);

  const isPreparing = useCallback(() => pending.current !== null, []);
  const discardPreparation = useCallback(() => {
    pending.current = null;
    setStatus("");
  }, []);
  return { status, preparing: status === PREPARING, isPreparing, discardPreparation };
}
