import type { PiCommandAction } from "../../../shared/pi";

type ImageRef = { tempPath: string; mimeType: string };

/** Publish input facts before transport; sending is not an acknowledgment or settlement. */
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

/** User-command orchestration independent of React, Redux, and native transport. */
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
