import { piRpcSendRawAndWaitForResponsePayload } from "../../../services/piRpc";
import {
  invalidatePiSessionMutation,
  piSessionMutationToken,
  serializeSessionMutation,
} from "../../../services/piRpcMutations";
import { assertSuccessfulPiNameResponse, confirmedPiSessionName } from "../../../lib/piSessionName";

const owners = new WeakMap<object, { name: string; sessionFile: string; issued?: string }>();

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
  const ownsName = () =>
    owners.get(generation) === owner && piSessionMutationToken(sessionId) === generation;
  const current = () => isCurrent() && ownsName();
  return serializeSessionMutation(sessionId, async () => {
    if (!current()) return;
    const before = await request(sessionId, "get_state");
    if (!current()) return;
    const named = confirmedPiSessionName(before);
    if (
      sessionFile(before) !== owner.sessionFile ||
      (named !== owner.name && named !== owner.issued)
    ) {
      forgetAutomaticSessionName(sessionId);
      return;
    }
    if (named !== name) {
      owner.issued = name;
      await request(sessionId, "set_session_name", name);
    }
    if (!ownsName()) return;
    const after = await request(sessionId, "get_state");
    if (!ownsName()) return;
    if (sessionFile(after) !== owner.sessionFile || confirmedPiSessionName(after) !== name) {
      forgetAutomaticSessionName(sessionId);
      throw new Error("Pi did not confirm the automatic session name.");
    }
    owner.name = name;
    owner.issued = undefined;
    if (current()) project(name);
  });
}

export function renameOperatorSession(
  sessionId: string,
  name: string,
  project: (name: string) => void,
) {
  forgetAutomaticSessionName(sessionId);
  return serializeSessionMutation(sessionId, async () => {
    await request(sessionId, "set_session_name", name);
    project(name);
  });
}
