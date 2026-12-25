import {
  routePiCommand,
  type CompactionRequestTracker,
  type PiCommandAction,
} from "../../../shared/pi";
import { piImageAttachmentActivityLabel } from "../domain/piImageActivity";

export type ImageRef = { tempPath: string; mimeType: string };
export type ComposerAttachmentRef = ImageRef | { id: string; mimeType?: string };
export type QueuedInputMode = "followUp" | "steer";

export function composerAttachmentRefs(attachments: readonly ComposerAttachmentRef[]) {
  const pasted: ImageRef[] = [];
  const dropped: string[] = [];
  let imageCount = 0;
  for (const attachment of attachments) {
    if (attachment.mimeType) imageCount += 1;
    if ("tempPath" in attachment)
      pasted.push({ tempPath: attachment.tempPath, mimeType: attachment.mimeType });
    else dropped.push(attachment.id);
  }
  return {
    images: pasted.length ? pasted : undefined,
    attachmentIds: dropped.length ? dropped : undefined,
    imageCount,
    fileCount: attachments.length - imageCount,
  };
}

export function attachmentOnlyLabel(imageCount: number, fileCount = 0) {
  if (!fileCount) return piImageAttachmentActivityLabel(imageCount);
  const files = `${fileCount} ${fileCount === 1 ? "file" : "files"} attached`;
  return imageCount ? `${files} · ${piImageAttachmentActivityLabel(imageCount)}` : files;
}

type ComposerAvailability = { canSend: boolean; isRunning: boolean; isCompacting: boolean };

export function isComposerSlashCommand(text: string): boolean {
  return /^\/[a-z0-9][a-z0-9._:-]*(?:\s|$)/i.test(text);
}

function canSubmit({ canSend, isCompacting }: ComposerAvailability) {
  return canSend && !isCompacting;
}

export function sendComposerInput<Attachment extends ComposerAttachmentRef>(
  input: ComposerAvailability & {
    raw: string;
    attachments: Attachment[];
    queueMode: QueuedInputMode;
  },
  ports: {
    clearDraft: () => void;
    clearAttachments: () => void;
    resetHistory: () => void;
    queue: (text: string, mode: QueuedInputMode, attachments: Attachment[]) => boolean;
    command: (action: PiCommandAction) => void;
    prompt: (text: string, attachments: Attachment[]) => void;
    reject: (message: string) => void;
  },
): boolean {
  const { attachments } = input;
  const text = input.raw.trim();
  if ((!text && !attachments.length) || !canSubmit(input)) return false;

  const action = text ? routePiCommand(text) : null;
  const slashCommand = action && (action.type !== "send-prompt" || isComposerSlashCommand(text));
  if (slashCommand && attachments.some((item) => !item.mimeType)) {
    ports.reject("Remove dropped files before running a slash command.");
    return false;
  }
  if (action && action.type !== "send-prompt") {
    if (attachments.length) {
      ports.reject(
        attachments.some((item) => !("tempPath" in item))
          ? "Remove dropped attachments before running a slash command."
          : "Remove pasted image attachments before running a slash command.",
      );
      return false;
    }
    if (input.isRunning) return false;
    ports.clearDraft();
    ports.resetHistory();
    ports.command(action);
    return true;
  }
  if (input.isRunning) {
    if (!ports.queue(text, input.queueMode, attachments)) return false;
    ports.clearAttachments();
    ports.resetHistory();
    return true;
  }
  ports.clearDraft();
  ports.resetHistory();
  ports.prompt(text, attachments);
  return true;
}

export function sendComposerQuestionnaire<Attachment extends ComposerAttachmentRef>(
  message: string,
  availability: ComposerAvailability & { confirmation?: boolean; questionnaireAnswerKey?: string },
  attachments: readonly Attachment[],
  ports: {
    prompt: (text: string, attachments: Attachment[], questionnaireAnswerKey?: string) => void;
    queue: (
      text: string,
      mode: QueuedInputMode,
      attachments: Attachment[],
      options: { preserveDraft: true; questionnaireAnswerKey?: string },
    ) => boolean;
    take: (attachments: readonly Attachment[]) => void;
  },
): boolean {
  const text = message.trim();
  if (!text || !canSubmit(availability)) return false;
  const images = attachments.filter((item) => item.mimeType);
  const { questionnaireAnswerKey } = availability;
  if (availability.isRunning) {
    if (
      availability.confirmation ||
      !ports.queue(text, "followUp", images, {
        preserveDraft: true,
        ...(questionnaireAnswerKey ? { questionnaireAnswerKey } : {}),
      })
    )
      return false;
    ports.take(images);
  } else if (questionnaireAnswerKey) ports.prompt(text, images, questionnaireAnswerKey);
  else ports.prompt(text, images);
  return true;
}

export function sendComposerQuickReply(
  label: string,
  key: string,
  availability: ComposerAvailability & { queueOccupied: boolean },
  ports: {
    prompt: (text: string, attachments: []) => void;
    queue: (
      text: string,
      mode: QueuedInputMode,
      attachments: [],
      options: { preserveDraft: true; quickReplyKey: string },
    ) => boolean;
  },
): boolean {
  const text = label.trim();
  if (!text || text.startsWith("/") || !canSubmit(availability) || availability.queueOccupied) {
    return false;
  }
  if (availability.isRunning) {
    return ports.queue(text, "followUp", [], { preserveDraft: true, quickReplyKey: key });
  }
  ports.prompt(text, []);
  return true;
}

export function submitComposerPrompt<Attachment extends ComposerAttachmentRef>(
  input: { sessionId: string; text: string; attachments: Attachment[] },
  ports: {
    clearAttachments: () => void;
    beforeSubmit?: () => void;
    newRequestId: () => string;
    record: (text: string, requestId: string, imageCount?: number) => void;
    send: Parameters<typeof submitSessionPrompt>[1]["send"];
    fail: (error: unknown, action: string) => void;
    release: (attachments: readonly Attachment[]) => void;
  },
) {
  const { sessionId, text, attachments } = input;
  const { images, attachmentIds, imageCount, fileCount } = composerAttachmentRefs(attachments);
  ports.clearAttachments();
  ports.beforeSubmit?.();
  const requestId = ports.newRequestId();
  const sent = submitSessionPrompt(
    {
      sessionId,
      requestId,
      text,
      displayText: text || attachmentOnlyLabel(imageCount, fileCount),
      images,
      attachmentIds,
    },
    {
      recordInput: (displayText) =>
        ports.record(displayText, requestId, text && imageCount ? imageCount : undefined),
      send: ports.send,
    },
  );
  return Promise.resolve(sent)
    .catch((error: unknown) => ports.fail(error, "send Pi input"))
    .finally(() => ports.release(attachments));
}

export function composerCompactionPorts(
  tracker: CompactionRequestTracker,
  ports: {
    newRequestId: () => string;
    setCompacting: (compacting: boolean, label: string | null) => void;
    diagnose: (error: unknown, action: string) => void;
  },
) {
  return {
    compactionRequested: () => {
      ports.setCompacting(true, "Compacting context...");
      const requestId = ports.newRequestId();
      tracker.requested(requestId);
      return requestId;
    },
    compactionFailed: (error: unknown, requestId: string) => {
      if (!tracker.failed(requestId)) return;
      ports.setCompacting(false, null);
      ports.diagnose(error, "compact context");
    },
  };
}

export function submitSessionPrompt(
  input: {
    sessionId: string;
    text: string;
    displayText: string;
    images?: ImageRef[];
    attachmentIds?: string[];
    requestId?: string;
  },
  ports: {
    recordInput: (displayText: string) => void;
    send: (
      sessionId: string,
      text: string,
      images: ImageRef[] | undefined,
      recorded: boolean,
      requestId?: string,
      streamingBehavior?: QueuedInputMode,
      attachmentIds?: string[],
    ) => Promise<void>;
  },
) {
  ports.recordInput(input.displayText);
  if (input.attachmentIds) {
    return ports.send(
      input.sessionId,
      input.text,
      input.images,
      true,
      input.requestId,
      undefined,
      input.attachmentIds,
    );
  }
  return input.requestId
    ? ports.send(input.sessionId, input.text, input.images, true, input.requestId)
    : ports.send(input.sessionId, input.text, input.images, true);
}

type CommandPorts = {
  sendRaw: (json: string) => Promise<void>;
  compactionRequested: () => string | void;
  compactionFailed?: (error: unknown, requestId: string) => void;
  turnStarted: () => void;
  inputRecorded: (text: string) => void;
  rejected: (message: string) => void;
  failed: (error: unknown, action: string) => void;
  renameFailed: (error: unknown) => void;
  rename?: (name: string) => void | Promise<void>;
  openUi: (target: "settings" | "model-picker") => void;
  requestAuth?: (command: { mode: "login" | "logout"; providerRef?: string }) => void;
};

export function executeSessionCommand(action: PiCommandAction | null, ports: CommandPorts) {
  if (!action) return;
  switch (action.type) {
    case "rpc": {
      const requestId = action.startCompacting ? ports.compactionRequested() : undefined;
      const json = requestId
        ? JSON.stringify({ ...JSON.parse(action.json), id: requestId })
        : action.json;
      if (action.lockInput) ports.turnStarted();
      const failed = (error: unknown) => {
        if (requestId && ports.compactionFailed) ports.compactionFailed(error, requestId);
        else ports.failed(error, "send Pi RPC command");
      };
      try {
        void Promise.resolve(ports.sendRaw(json)).catch(failed);
      } catch (error) {
        failed(error);
      }
      break;
    }
    case "rpc+dispatch":
      ports.inputRecorded(action.dispatchText);
      void Promise.resolve(ports.sendRaw(action.json)).catch((error: unknown) =>
        ports.failed(error, "send Pi RPC command"),
      );
      break;
    case "error":
      ports.rejected(action.message);
      break;
    case "rename":
      if (!ports.rename) ports.rejected("Rename is not available for this AI session.");
      else void Promise.resolve(ports.rename(action.name)).catch(ports.renameFailed);
      break;
    case "show-settings":
      ports.openUi("settings");
      break;
    case "show-model-picker":
      ports.openUi("model-picker");
      break;
    case "auth-login":
      ports.requestAuth?.({ mode: "login", providerRef: action.providerRef });
      break;
    case "auth-logout":
      ports.requestAuth?.({ mode: "logout" });
      break;
    case "send-prompt":
    case "ignore":
      break;
  }
}
