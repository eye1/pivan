export interface GuidedLaunchRequest {
  rpcSessionId: string;
  prompt: string;
  sessionName: string;
  autostart: boolean;
}

export interface GuidedLaunchCapabilities {
  isCurrent?(): boolean;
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
  const current = () => {
    if (ports.isCurrent && !ports.isCurrent())
      throw new Error("Creator workspace changed; inspect the retained session before continuing.");
  };
  current();
  ports.connecting();
  const cockpitSessionId = await ports.start();
  current();
  const prompt = ports.preparePrompt ? await ports.preparePrompt() : request.prompt;
  current();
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
  current();
  await ports.name(request.sessionName);
  current();
  // Provenance failure preserves the name and does not block creation.
  await ports.rememberName(request.sessionName).catch(() => {});
  current();
  warnings.push(...(await ports.configure()));
  current();
  ports.recordPrompt(cockpitSessionId, prompt);
  ports.connected(cockpitSessionId, request.sessionName);
  ports.land(cockpitSessionId);
  ports.running();
  await ports.sendPrompt(prompt);
  current();
  ports.warnings(warnings);
  return { rpcSessionId: request.rpcSessionId, cockpitSessionId, prompt };
}
