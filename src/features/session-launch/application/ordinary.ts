import type { LaunchLifetime } from "./lifetime";

export interface OrdinaryLaunchRequest {
  sessionId: string;
  sessionName: string;
  initialPrompt?: string;
  resume: "selected" | "picker" | null;
}

export interface OrdinaryLaunchCapabilities {
  start(): Promise<number>;
  name(name: string): Promise<void>;
  configure(isCurrent: () => boolean): Promise<string[]>;
  restore(isCurrent: () => boolean): Promise<void>;
  connected(cockpitSessionId: number, warnings: string[]): void;
  recordInitialPrompt(cockpitSessionId: number, prompt: string): void;
  resumeSelected(cockpitSessionId: number): Promise<void>;
  sendRaw(json: string): Promise<void>;
  running(): void;
  sendPrompt(prompt: string): Promise<void>;
  restoredContinueInput?(): string | null;
  sendRestoredContinue?(input: string): Promise<void>;
  failed(error: unknown, context: string): void;
}

export async function launchOrdinarySession(
  request: OrdinaryLaunchRequest,
  lifetime: LaunchLifetime,
  ports: OrdinaryLaunchCapabilities,
): Promise<void> {
  const initialPrompt = request.resume ? undefined : request.initialPrompt;
  let cockpitSessionId: number;
  try {
    cockpitSessionId = await ports.start();
  } catch (error) {
    if (lifetime.isCurrent()) ports.failed(error, "start AI session");
    lifetime.cancel();
    return;
  }
  if (!lifetime.isCurrent()) return;
  if (request.resume !== "selected") {
    try {
      await ports.name(request.sessionName);
    } catch (error) {
      if (lifetime.isCurrent()) ports.failed(error, "initialize AI session name");
      lifetime.cancel();
      return;
    }
  }
  if (!lifetime.isCurrent()) return;
  let warnings: string[] = [];
  try {
    if (request.resume === "selected") await ports.restore(lifetime.isCurrent);
    else if (!request.resume) warnings = await ports.configure(lifetime.isCurrent);
  } catch (error) {
    if (lifetime.isCurrent())
      ports.failed(
        error,
        request.resume ? "restore resumed session preferences" : "configure AI session",
      );
    lifetime.cancel();
    return;
  }
  if (!lifetime.isCurrent()) return;
  if (initialPrompt) ports.recordInitialPrompt(cockpitSessionId, initialPrompt);
  ports.connected(cockpitSessionId, warnings);
  if (request.resume) {
    if (!(await lifetime.waitUntilReady()) || !lifetime.isCurrent()) return;
    try {
      if (request.resume === "selected") {
        await ports.resumeSelected(cockpitSessionId);
        if (!lifetime.isCurrent()) return;
        await ports.sendRaw(JSON.stringify({ type: "get_state" }));
        if (!lifetime.isCurrent()) return;
        await ports.sendRaw(JSON.stringify({ type: "get_messages" }));
      } else {
        await ports.sendRaw(JSON.stringify({ type: "list_sessions" }));
      }
    } catch (error) {
      if (lifetime.isCurrent()) {
        ports.failed(
          error,
          request.resume === "selected" ? "resume selected session" : "open resume picker",
        );
        lifetime.cancel();
      }
    }
  }
  if (initialPrompt && lifetime.isCurrent()) {
    ports.running();
    await ports.sendPrompt(initialPrompt);
  }
  const continueInput = request.resume === "selected" ? ports.restoredContinueInput?.() : null;
  if (continueInput && ports.sendRestoredContinue && lifetime.isCurrent()) {
    try {
      await ports.sendRestoredContinue(continueInput);
    } catch (error) {
      if (lifetime.isCurrent()) ports.failed(error, "continue restored session");
    }
  }
}

export interface CloseSessionCapabilities {
  preserveTiming?(): Promise<void>;
  clearPresentation(): void;
  clearFacts(): void;
  closeNative(): Promise<void>;
}

export async function closeSession(
  lifetime: LaunchLifetime | undefined,
  ports: CloseSessionCapabilities,
) {
  const timing = ports.preserveTiming?.();
  ports.clearPresentation();
  ports.clearFacts();
  lifetime?.cancel();
  await timing;
  await ports.closeNative();
}
