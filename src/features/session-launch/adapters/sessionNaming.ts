import { piRpcSendRawAndWaitForResponsePayload } from "../../../services/piRpc";
import {
  invalidatePiSessionMutation,
  piSessionMutationToken,
  serializeSessionMutation,
} from "../../../services/piRpcMutations";
import { assertSuccessfulPiNameResponse, confirmedPiSessionName } from "../../../lib/piSessionName";

// Imperative RPC transaction state, not a second source of displayed names.
// Unknown/reopened sessions deliberately have no automatic-name authority.
const owners = new WeakMap<object, { name: string; sessionFile: string }>();

function forgetAutomaticSessionName(sessionId: string) {
  owners.delete(piSessionMutationToken(sessionId));
  invalidatePiSessionMutation(sessionId);
}

async function request(sessionId: string, type: "get_state" | "set_session_name", name?: string) {
  const response = await piRpcSendRawAndWaitForResponsePayload(
    sessionId,
    JSON.stringify({ id: `pivan-name-${crypto.randomUUID()}`, type, ...(name ? { name } : {}) }),
    [type],
  );
  assertSuccessfulPiNameResponse(response, type);
  return response.data;
}

function sessionFile(data: unknown): string | null {
  const value = (data as { sessionFile?: unknown } | null)?.sessionFile;
  return typeof value === "string" && value ? value : null;
}

export async function rememberAutomaticSessionName(sessionId: string, name: string) {
  const token = piSessionMutationToken(sessionId);
  const data = await request(sessionId, "get_state");
  const file = sessionFile(data);
  if (token === piSessionMutationToken(sessionId) && file && confirmedPiSessionName(data) === name)
    owners.set(token, { name, sessionFile: file });
}

export function renameCreatedTaskSession(
  sessionId: string,
  name: string,
  isCurrent: () => boolean,
  project: (name: string) => void,
) {
  const generation = piSessionMutationToken(sessionId);
  const owner = owners.get(generation);
  if (!owner) return Promise.resolve();
  const current = () =>
    isCurrent() &&
    owners.get(generation) === owner &&
    piSessionMutationToken(sessionId) === generation;
  return serializeSessionMutation(sessionId, async () => {
    if (!current()) return;
    const before = await request(sessionId, "get_state");
    if (!current()) return;
    if (
      sessionFile(before) !== owner.sessionFile ||
      confirmedPiSessionName(before) !== owner.name
    ) {
      forgetAutomaticSessionName(sessionId);
      return;
    }
    if (owner.name !== name) await request(sessionId, "set_session_name", name);
    if (!current()) return;
    const after = await request(sessionId, "get_state");
    if (!current()) return;
    if (sessionFile(after) !== owner.sessionFile || confirmedPiSessionName(after) !== name) {
      forgetAutomaticSessionName(sessionId);
      throw new Error("Pi did not confirm the created-task session name.");
    }
    owner.name = name;
    project(name);
  });
}

export function renameOperatorSession(
  sessionId: string,
  name: string,
  project: (name: string) => void,
) {
  // Revoke before waiting: a pending automatic completion cannot project over /name.
  forgetAutomaticSessionName(sessionId);
  return serializeSessionMutation(sessionId, async () => {
    await request(sessionId, "set_session_name", name);
    project(name);
  });
}
