export interface GuidedLaunchRequest {
  rpcSessionId: string;
  prompt: string;
  sessionName: string;
  autostart: boolean;
  assistantId?: string;
  fromDialog: boolean;
}

export interface GuidedLaunchCapabilities {
  isCurrent?(): boolean;
  connecting(): void;
  start(): Promise<number>;
  preparePrompt?(): Promise<string>;
  configureCreator(): Promise<string | null | undefined>;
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

const continueWithoutNameProvenance = () => undefined;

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
  if (request.fromDialog || request.autostart) {
    try {
      const warning = await ports.configureCreator();
      if (warning) warnings.push(warning);
    } catch {
      warnings.push(
        "Could not save who looks after the task or the Autostart choice. Created tasks require manual Start.",
      );
    }
  }
  current();
  await ports.name(request.sessionName);
  current();
  await ports.rememberName(request.sessionName).catch(continueWithoutNameProvenance);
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
