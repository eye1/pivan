const pending = new Map<string, Promise<unknown>>();
const tokens = new Map<string, object>();

export function getPiRpcPendingMutationSessionCount(): number {
  return pending.size;
}

export function piSessionMutationToken(sessionId: string): object {
  let token = tokens.get(sessionId);
  if (!token) {
    token = {};
    tokens.set(sessionId, token);
  }
  return token;
}

export function invalidatePiSessionMutation(sessionId: string) {
  tokens.delete(sessionId);
}

export function serializeSessionMutation<T>(
  sessionId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = pending.get(sessionId) ?? Promise.resolve();
  const runNext = () => operation();
  const result = previous.then(runNext, runNext);
  pending.set(sessionId, result);
  const releaseIfCurrent = () => {
    if (pending.get(sessionId) === result) pending.delete(sessionId);
  };
  void result.then(releaseIfCurrent, releaseIfCurrent);
  return result;
}
