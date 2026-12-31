import { vi } from "vitest";
import { invoke, listen, type EventCallback } from "../../services/nativeTransport";
import type { PiRpcEventSetters } from "../../hooks/usePiRpcEvents";
import type { SessionEventSource } from "../../features/session-events/application";

type Payload<K extends keyof SessionEventSource> = Parameters<
  Parameters<SessionEventSource[K]>[0]
>[0];
type Events = {
  "agent-start": Payload<"handleAgentStart">;
  "agent-end": Payload<"handleAgentEnd">;
  status: Payload<"handleStatus">;
  error: Payload<"handleError">;
  text: Payload<"handleText">;
  thinking: Payload<"handleThinking">;
  "message-end": Payload<"handleMessageEnd">;
  "tool-use": Payload<"handleToolUse">;
  "tool-result": Payload<"handleToolResult">;
  "tool-output-update": Payload<"handleToolOutputUpdate">;
  done: Payload<"handleDone">;
  response: Payload<"handleResponse">;
  "workspace-commands": Payload<"handleWorkspaceCommands">;
  "compaction-start": Payload<"handleCompactionStart">;
  "compaction-end": Payload<"handleCompactionEnd">;
};

export function fakePiBridge(responseReady?: Promise<void>) {
  const listeners = new Map<string, EventCallback<unknown>>();
  const release = vi.fn((event: string) => listeners.delete(event));
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  vi.mocked(listen)
    .mockReset()
    .mockImplementation(async (event, handler) => {
      if (event === "pi-rpc:response") await responseReady;
      listeners.set(event, handler);
      return () => {
        release(event);
      };
    });
  return {
    listeners,
    release,
    emit<K extends keyof Events>(name: K, payload: Events[K]) {
      const event = `pi-rpc:${name}`;
      const handler = listeners.get(event);
      if (!handler) throw new Error(`Not listening for ${event}`);
      handler({ event, id: 1, payload });
    },
  };
}

export function piEventSetters(): PiRpcEventSetters & {
  setAllCommands: ReturnType<typeof vi.fn<PiRpcEventSetters["setAllCommands"]>>;
} {
  const ignore = () => {};
  return {
    setCurrentModel: ignore,
    setCurrentThinkingLevel: ignore,
    setContextPct: ignore,
    setSessionCost: ignore,
    setSessionUsage: ignore,
    setSessionCompactionCount: ignore,
    setSessionUserMessageCount: ignore,
    setTurnCount: ignore,
    setAvailableModels: ignore,
    setAllCommands: vi.fn<PiRpcEventSetters["setAllCommands"]>(),
    setResumeSessions: ignore,
    setInputText: ignore,
    setSettingsData: ignore,
    setTreeEntries: ignore,
    setIsCompacting: ignore,
    setCompactionLabel: ignore,
    setConfirmedSessionName: ignore,
    prepareSessionNameChange: ignore,
    inputRef: { current: null },
  };
}
