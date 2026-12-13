import { composerImageRefs, type ImageRef, type QueuedInputMode } from "./inputCommands";

export const ALREADY_QUEUED_HINT =
  "One message is already queued — edit or press Esc to cancel it.";

export function requestQueuedInput<Attachment extends ImageRef>(
  input: {
    occupied: boolean;
    text: string;
    mode: QueuedInputMode;
    attachments: readonly Attachment[];
  },
  ports: {
    newRequestId: () => string;
    notice: (message: string | null) => void;
    hold: (requestId: string, attachments: readonly Attachment[]) => void;
    record: (input: {
      requestId: string;
      mode: QueuedInputMode;
      text: string;
      imageCount?: number;
    }) => void;
    clearDraft: () => void;
    send: (
      text: string,
      images: ImageRef[] | undefined,
      requestId: string,
      mode: QueuedInputMode,
    ) => Promise<void>;
    rejected: (requestId: string, error: unknown) => void;
  },
) {
  if (input.occupied) {
    ports.notice(ALREADY_QUEUED_HINT);
    return false;
  }
  const { text, mode, attachments } = input;
  const requestId = ports.newRequestId();
  ports.notice(null);
  ports.hold(requestId, attachments);
  ports.record({
    requestId,
    mode,
    text,
    ...(attachments.length ? { imageCount: attachments.length } : {}),
  });
  ports.clearDraft();
  void Promise.resolve(ports.send(text, composerImageRefs(attachments), requestId, mode)).catch(
    (error: unknown) => ports.rejected(requestId, error),
  );
  return true;
}

export function cancelQueuedInput(
  status: "pending" | "queued" | "cancelling" | undefined,
  ports: {
    newRequestId: () => string;
    clearNotice: () => void;
    record: (cancelRequestId: string) => void;
    send: (json: string) => Promise<void>;
    rejected: (cancelRequestId: string, error: unknown) => void;
  },
) {
  if (!status) return false;
  if (status !== "queued") return true;
  const id = ports.newRequestId();
  ports.clearNotice();
  ports.record(id);
  void Promise.resolve(ports.send(JSON.stringify({ id, type: "clear_queue" }))).catch(
    (error: unknown) => ports.rejected(id, error),
  );
  return true;
}

export function restoreQueuedDraft(returned: string, draft: string) {
  return [returned, draft].filter((part) => part.trim()).join("\n\n");
}
