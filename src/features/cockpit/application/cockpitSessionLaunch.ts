export interface CockpitLaunchAttempt {
  generation: number;
  submitting: boolean;
}

export interface CockpitLaunchPorts<Request, Current, Template> {
  readCurrentOrigin: (request: Request) => Current | null;
  readTemplate: () => Promise<Template>;
  buildPrompt: (template: Template, request: Request, current: Current) => string;
  openSession: (prompt: string) => string | null;
  onLaunched: () => void;
  reportError: (message: string) => void;
  messages: { stale: string; template: string; launch: string };
}

export async function launchCockpitSession<
  Request extends { generation: number },
  Current,
  Template,
>(
  pending: Request | null,
  attempt: CockpitLaunchAttempt,
  ports: CockpitLaunchPorts<Request, Current, Template>,
): Promise<void> {
  if (!pending || attempt.submitting || pending.generation !== attempt.generation) return;
  attempt.submitting = true;
  const token = attempt.generation;
  const { messages } = ports;
  try {
    if (ports.readCurrentOrigin(pending) === null) throw new Error(messages.stale);
    const template = await ports.readTemplate().catch(() => {
      throw new Error(messages.template);
    });
    if (token !== attempt.generation) return;
    const current = ports.readCurrentOrigin(pending);
    if (current === null) throw new Error(messages.stale);
    const prompt = ports.buildPrompt(template, pending, current);
    let sessionId;
    try {
      sessionId = ports.openSession(prompt);
    } catch {
      throw new Error(messages.launch);
    }
    if (!sessionId) throw new Error(messages.launch);
    ports.onLaunched();
  } catch (error) {
    if (token !== attempt.generation) return;
    ports.reportError((error as Error).message);
    throw error;
  } finally {
    attempt.submitting = false;
  }
}
