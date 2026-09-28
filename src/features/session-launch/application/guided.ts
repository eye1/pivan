export interface GuidedLaunchRequest {
  rpcSessionId: string;
  prompt: string;
  sessionName: string;
  autostart: boolean;
}

export interface GuidedLaunchCapabilities {
  connecting(): void;
  start(): Promise<number>;
  preparePrompt?(): Promise<string>;
  configureAutostart(): Promise<unknown>;
  name(name: string): Promise<void>;
  rememberName(name: string): Promise<void>;
  configure(): Promise<string[]>;
  recordPrompt(cockpitSessionId: number, prompt: string): void;
  connected(cockpitSessionId: number, name: string): void;
  land(cockpitSessionId: number): void;
  running(): void;
  sendPrompt(prompt: string): Promise<void>;
  warnings(warnings: string[]): void;
}

/** Guided launch owns consent/provenance. It is deliberately not ordinary launch.
 * Prompt facts precede landing; actual prompt transport follows landing, as before. */
export async function launchGuidedSession(
  request: GuidedLaunchRequest,
  ports: GuidedLaunchCapabilities,
) {
  ports.connecting();
  const cockpitSessionId = await ports.start();
  const prompt = ports.preparePrompt ? await ports.preparePrompt() : request.prompt;
  const warnings: string[] = [];
  if (request.autostart) {
    try {
      await ports.configureAutostart();
    } catch {
      warnings.push(
        "Autostart unavailable: upgrade app/runtime together; created tickets require manual Kanban Start.",
      );
    }
  }
  await ports.name(request.sessionName);
  // Provenance failure preserves the name and does not block creation.
  await ports.rememberName(request.sessionName).catch(() => {});
  warnings.push(...(await ports.configure()));
  ports.recordPrompt(cockpitSessionId, prompt);
  ports.connected(cockpitSessionId, request.sessionName);
  ports.land(cockpitSessionId);
  ports.running();
  await ports.sendPrompt(prompt);
  ports.warnings(warnings);
  return { rpcSessionId: request.rpcSessionId, cockpitSessionId, prompt };
}
