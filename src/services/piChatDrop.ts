import { invoke, listen } from "./nativeTransport";

export type DroppedChatAttachment = {
  id: string;
  name: string;
  byteSize: number;
  mimeType?: string;
  previewUrl?: string;
};

export function listenChatDrop(
  handle: (drop: { ticket: string; target: string; position: { x: number; y: number } }) => void,
) {
  return listen<Parameters<typeof handle>[0]>("pi-chat-drop", ({ payload }) => handle(payload), {
    target: { kind: "Webview", label: "main" },
  });
}

export function setChatDropTarget(target: string, sessionId?: string) {
  return invoke<void>("pi_rpc_chat_drop_target", { target, sessionId });
}

export function claimChatDrop(ticket: string, target: string) {
  return invoke<{ attachments: DroppedChatAttachment[]; refused: string[] }>(
    "pi_rpc_claim_chat_drop",
    { ticket, target },
  );
}

export function releaseChatDrop(sessionId: string, attachments: DroppedChatAttachment[]) {
  if (!attachments.length) return Promise.resolve();
  return invoke<void>("pi_rpc_release_chat_drop", {
    sessionId,
    attachmentIds: attachments.map(({ id }) => id),
  });
}
