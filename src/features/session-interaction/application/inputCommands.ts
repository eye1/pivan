import {
  routePiCommand,
  type CompactionRequestTracker,
  type PiCommandAction,
} from "../../../shared/pi";
import { piImageAttachmentActivityLabel } from "../domain/piImageActivity";

export type ImageRef = { tempPath: string; mimeType: string };
export type QueuedInputMode = "followUp" | "steer";

export function composerImageRefs(attachments: readonly ImageRef[]): ImageRef[] | undefined {
  return attachments.length
    ? attachments.map(({ tempPath, mimeType }) => ({ tempPath, mimeType }))
    : undefined;
}

type ComposerAvailability = { canSend: boolean; isRunning: boolean; isCompacting: boolean };

function canSubmit({ canSend, isCompacting }: ComposerAvailability) {
  return canSend && !isCompacting;
}

export function sendComposerInput<Attachment>(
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
  if (action && action.type !== "send-prompt") {
    if (attachments.length) {
      ports.reject("Remove pasted image attachments before running a slash command.");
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

export function sendComposerQuestionnaire(
  message: string,
  availability: ComposerAvailability,
  submit: (text: string) => void,
) {
  const text = message.trim();
  if (text && canSubmit(availability) && !availability.isRunning) submit(text);
}

export function submitComposerPrompt<Attachment extends ImageRef>(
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
  ports.clearAttachments();
  ports.beforeSubmit?.();
  const requestId = ports.newRequestId();
  const sent = submitSessionPrompt(
    {
      sessionId,
      requestId,
      text,
      displayText: text || piImageAttachmentActivityLabel(attachments.length),
      images: composerImageRefs(attachments),
    },
    {
      recordInput: (displayText) =>
        ports.record(
          displayText,
          requestId,
          text && attachments.length ? attachments.length : undefined,
        ),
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
    ) => Promise<void>;
  },
) {
  ports.recordInput(input.displayText);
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
  requestSettings: () => void;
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
      ports.requestSettings();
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
