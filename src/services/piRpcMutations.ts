// Serialize multi-request name transactions with underlying Pi session mutations.
// Tokens invalidate callers immediately, before an identity mutation waits its turn.
const pending = new Map<string, Promise<unknown>>();
const tokens = new Map<string, object>();

/** Sessions with a pending serialized chain, not the number of queued operations. */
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
  const result = (pending.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(operation);
  pending.set(sessionId, result);
  void result
    .finally(() => {
      if (pending.get(sessionId) === result) pending.delete(sessionId);
    })
    .catch(() => {});
  return result;
}
