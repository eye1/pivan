interface ActivationOrigin {
  sessionId: number;
  rpcSessionId: string | undefined;
  explicitTaskPath: string | null;
  guidedCreate: boolean;
  receiptCapable: boolean;
}

interface ActivationTask {
  taskPath: string;
  shellContext: { taskPath?: string | null; epicId?: string | null; epicPath?: string | null };
}

export interface TaskActivationCapabilities {
  /** Watcher-only evidence resolves only one registered live session. */
  resolveOrigin: (sessionId: number | undefined) => ActivationOrigin | null;
  isCurrentOrigin: (origin: ActivationOrigin) => boolean;
  clear: (sessionId: number) => void;
  refreshTouchedFiles: (paths: string[]) => Promise<void>;
  refreshTask: (taskPath: string) => Promise<ActivationTask | null>;
  remember: (sessionId: number, taskPath: string) => void;
  updateShellContext: (
    rpcSessionId: string,
    context: ActivationTask["shellContext"],
  ) => Promise<unknown>;
  activated: (sessionId: number) => void;
  loadArtifacts: (sessionId: number) => Promise<void>;
}

/** Assignment is session fact, never navigation. Native admission is not owned here. */
export async function activateCockpitTask(
  input: { taskPath: string; filePaths?: string[]; sessionId?: number },
  ports: TaskActivationCapabilities,
): Promise<void> {
  const origin = ports.resolveOrigin(input.sessionId);
  if (!origin) return;
  const explicit = input.sessionId !== undefined;
  if (origin.explicitTaskPath && origin.explicitTaskPath !== input.taskPath && !explicit) return;
  if (!origin.explicitTaskPath && !explicit && origin.guidedCreate) {
    if (!origin.receiptCapable) ports.clear(origin.sessionId);
    return;
  }
  if (input.filePaths?.length) await ports.refreshTouchedFiles(input.filePaths);
  const task = await ports.refreshTask(input.taskPath);
  if (!task) return;
  // Operator-approved correction: a late activation cannot resurrect a closed
  // session or assign work to a different RPC occupant of the numeric ID.
  if (!ports.isCurrentOrigin(origin)) return;
  ports.clear(origin.sessionId);
  ports.remember(origin.sessionId, task.taskPath);
  if (origin.rpcSessionId)
    void ports.updateShellContext(origin.rpcSessionId, task.shellContext).catch(() => {});
  ports.activated(origin.sessionId);
  await ports.loadArtifacts(origin.sessionId).catch(() => {});
}
