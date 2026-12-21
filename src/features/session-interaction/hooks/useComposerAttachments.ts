import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type RefObject,
} from "react";
import { prepareComposerAttachments } from "../application/composerAttachments";
import { piRpcDeleteTempImageAttachment } from "../../../services/piRpc";
import {
  createPendingPiImageAttachment,
  imageFilesFromClipboardPaste,
  type PendingPiImageAttachment,
} from "../../../services/piImageAttachments";
import { releaseChatDrop, type DroppedChatAttachment } from "../../../services/piChatDrop";
import { useComposerFileDrop } from "./useComposerFileDrop";

export type ComposerAttachment = PendingPiImageAttachment | DroppedChatAttachment;

export function useComposerAttachments({
  sessionId,
  identity,
  dropEnabled,
  inputRef,
  onError,
}: {
  sessionId: string;
  identity: string;
  dropEnabled: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onError: (error: unknown, action: string) => void;
}) {
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const current = useRef<ComposerAttachment[]>([]);
  const generation = useRef(0);
  const preparingImages = useRef(0);
  const owner = useRef<(attachments: readonly ComposerAttachment[]) => void>(() => {});

  const update = useCallback((change: (old: ComposerAttachment[]) => ComposerAttachment[]) => {
    current.current = change(current.current);
    setAttachments(current.current);
  }, []);
  const restore = useCallback(
    (restored: readonly ComposerAttachment[]) => update((old) => [...old, ...restored]),
    [update],
  );
  const release = useCallback(
    (released: readonly ComposerAttachment[]) => {
      const dropped: DroppedChatAttachment[] = [];
      for (const attachment of released) {
        if (!("tempPath" in attachment)) {
          dropped.push(attachment);
          continue;
        }
        URL.revokeObjectURL(attachment.previewUrl);
        void Promise.resolve(piRpcDeleteTempImageAttachment(attachment.tempPath)).catch(
          (error: unknown) => onError(error, "clean up pasted image attachment"),
        );
      }
      void releaseChatDrop(sessionId, dropped).catch((error: unknown) =>
        onError(error, "clean up dropped attachments"),
      );
    },
    [onError, sessionId],
  );
  useEffect(() => {
    owner.current = release;
  }, [release]);
  useEffect(() => {
    let retired = false;
    queueMicrotask(() => {
      if (!retired) setAttachments(current.current);
    });
    return () => {
      retired = true;
      generation.current += 1;
      owner.current(current.current);
      current.current = [];
    };
  }, [identity, sessionId]);

  const remove = useCallback(
    (id: string) => {
      release(current.current.filter((item) => item.id === id));
      update((old) => old.filter((item) => item.id !== id));
    },
    [release, update],
  );
  const take = useCallback(
    (taken?: readonly ComposerAttachment[]) =>
      update((old) => (taken ? old.filter((item) => !taken.includes(item)) : [])),
    [update],
  );
  const paste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = imageFilesFromClipboardPaste(event.nativeEvent);
      if (!files.length) return;
      event.preventDefault();
      const pastedInto = generation.current;
      preparingImages.current += 1;
      void prepareComposerAttachments(files, {
        prepare: createPendingPiImageAttachment,
        isCurrent: () => generation.current === pastedInto,
        release,
        failed: (error) => onError(error, "attach pasted image"),
        add: restore,
      }).finally(() => {
        preparingImages.current -= 1;
      });
    },
    [onError, release, restore],
  );

  const drop = useComposerFileDrop({
    inputRef,
    sessionId,
    identity,
    enabled: dropEnabled,
    onStage: restore,
  });
  const hasUnsentAttachments = () =>
    current.current.length > 0 || preparingImages.current > 0 || drop.isPreparing();
  return {
    attachments,
    current,
    restore,
    release,
    remove,
    take,
    paste,
    drop,
    hasUnsentAttachments,
  };
}
