interface SessionForkRequest {
  rpcSessionId: string;
  entryId: string;
  isCurrent: () => boolean;
}

interface SessionForkPorts {
  flushSessionTiming: (rpcSessionId: string) => Promise<void>;
  forkAndPublish: (request: SessionForkRequest) => Promise<string | null>;
  setActiveSessionPath: (path: string) => void;
  reportError: (error: unknown) => void;
}

export async function forkSessionHistory(request: SessionForkRequest, ports: SessionForkPorts) {
  const { rpcSessionId, isCurrent } = request;
  try {
    await ports.flushSessionTiming(rpcSessionId);
    if (!isCurrent()) return;
    const path = await ports.forkAndPublish(request);
    if (path && isCurrent()) ports.setActiveSessionPath(path);
  } catch (error) {
    if (isCurrent()) ports.reportError(error);
  }
}
