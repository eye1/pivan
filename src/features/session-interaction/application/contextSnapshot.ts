import {
  contextRecord,
  estimateContext,
  finiteNonnegative,
  projectContext,
  type ContextComposition,
  type ContextEstimate,
} from "../../../shared/contextComposition";
import type { PiRpcResponsePayload } from "../../../types/piRpc";

interface Identity {
  id: string;
  path: string | null;
  model: string;
  capacity: number;
  messageCount: number;
}
function identity(data: unknown): Identity | null {
  const state = contextRecord(data);
  const model = contextRecord(state?.model);
  if (
    typeof state?.sessionId !== "string" ||
    !state.sessionId ||
    typeof model?.provider !== "string" ||
    typeof model.id !== "string" ||
    !finiteNonnegative(model.contextWindow) ||
    model.contextWindow === 0 ||
    !finiteNonnegative(state.messageCount) ||
    state.isCompacting === true
  )
    return null;
  return {
    id: state.sessionId,
    path: typeof state.sessionFile === "string" ? state.sessionFile : null,
    model: `${model.provider}/${model.id}`,
    capacity: model.contextWindow,
    messageCount: state.messageCount,
  };
}
const sameIdentity = (a: Identity, b: Identity) =>
  a.id === b.id &&
  a.path === b.path &&
  a.model === b.model &&
  a.capacity === b.capacity &&
  a.messageCount === b.messageCount;

export interface ContextSnapshotPorts {
  send(command: "get_state" | "get_messages" | "get_session_stats", id: string): Promise<void>;
  publish(value: ContextComposition): void;
  requestId(): string;
  now(): number;
  timeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** One visible consumer, one in-flight read batch, one coalesced boundary, no automatic retry. */
export function createContextSnapshot(ports: ContextSnapshotPorts) {
  let disposed = false;
  let epoch = 0;
  let scheduled: unknown;
  let queued = false;
  let lastIdentity: Identity | null = null;
  let batch: {
    epoch: number;
    ids: Record<string, string>;
    deadline: unknown;
    identity?: Identity;
    estimate?: ContextEstimate;
    usage?: { capacity: number; occupied: number };
  } | null = null;
  let lastState: ContextComposition["state"] | undefined;
  const publish = (value: ContextComposition) => {
    if (!disposed && (value.state === "known" || value.state !== lastState)) {
      lastState = value.state;
      ports.publish(value);
    }
  };
  const release = () => {
    if (batch) ports.clearTimeout(batch.deadline);
    batch = null;
  };
  const schedule = () => {
    if (disposed || batch || scheduled !== undefined) return;
    scheduled = ports.timeout(() => {
      scheduled = undefined;
      begin();
    }, 150);
  };
  const finish = (value: ContextComposition) => {
    release();
    publish(value);
    if (queued) {
      queued = false;
      schedule();
    }
  };
  const send = (
    command: "get_state" | "get_messages" | "get_session_stats",
    key: string = command,
  ) => {
    const current = batch;
    if (!current) return;
    const id = ports.requestId();
    current.ids[key] = id;
    void ports.send(command, id).catch(() => {
      if (batch === current) finish({ state: "unavailable", reason: "send-failed" });
    });
  };
  const begin = () => {
    if (disposed) return;
    batch = {
      epoch,
      ids: {},
      deadline: ports.timeout(() => {
        finish({ state: "unavailable", reason: "snapshot-timeout" });
      }, 5000),
    };
    publish({ state: "updating", reason: "reading-current-context" });
    send("get_state");
  };
  function invalidate(refresh = false) {
    if (disposed) return;
    epoch++;
    publish({ state: "stale", reason: "context-changed" });
    // No raw payload is retained. Obsolete requests drain or hit their finite deadline.
    if (batch) {
      batch.estimate = undefined;
      batch.usage = undefined;
    }
    if (scheduled !== undefined) {
      ports.clearTimeout(scheduled);
      scheduled = undefined;
    }
    queued = refresh;
    if (!batch && refresh) {
      queued = false;
      schedule();
    }
  }
  function response(payload: PiRpcResponsePayload) {
    const current = batch;
    if (disposed) return;
    const key =
      current && Object.keys(current.ids).find((key) => current.ids[key] === payload.responseId);
    if (!current || !key) {
      // Ordinary state acknowledgments are observations too, never settlement authority.
      const observed =
        payload.command === "get_state" && payload.success !== false
          ? identity(payload.data)
          : null;
      const expected = current?.identity ?? lastIdentity;
      if (observed && expected && !sameIdentity(expected, observed)) invalidate(true);
      return;
    }
    delete current.ids[key];
    if (current.epoch !== epoch) {
      finish({ state: "stale", reason: "context-changed" });
      return;
    }
    if (payload.success === false) {
      finish({ state: "unavailable", reason: "read-failed" });
      return;
    }
    const data = contextRecord(payload.data);
    if (key === "get_state") {
      const observed = identity(data);
      if (!observed) {
        finish({ state: "unavailable", reason: "identity-unavailable" });
        return;
      }
      current.identity = observed;
      send("get_messages");
      send("get_session_stats");
    } else if (key === "get_messages") {
      if (!Array.isArray(data?.messages)) {
        finish({ state: "unavailable", reason: "messages-unavailable" });
        return;
      }
      current.estimate = estimateContext(data.messages);
    } else if (key === "get_session_stats") {
      const expected = current.identity;
      const usage = contextRecord(data?.contextUsage);
      if (
        !expected ||
        data?.sessionId !== expected.id ||
        (data?.sessionFile ?? null) !== expected.path ||
        usage?.contextWindow !== expected.capacity ||
        !finiteNonnegative(usage.tokens)
      ) {
        finish({ state: "unavailable", reason: "usage-unavailable-or-mismatched" });
        return;
      }
      current.usage = { capacity: expected.capacity, occupied: usage.tokens };
    } else if (key === "confirm") {
      const confirmed = identity(data);
      if (!confirmed || !current.identity || !sameIdentity(current.identity, confirmed)) {
        finish({ state: "unavailable", reason: "inconsistent-snapshot" });
        return;
      }
      lastIdentity = confirmed;
      const sample: ContextComposition = {
        state: "known",
        estimate: current.estimate,
        ...current.usage,
        sampledAt: ports.now(),
        identity: {
          logicalSessionId: confirmed.id,
          sessionPath: confirmed.path,
          model: confirmed.model,
          requestGeneration: current.epoch,
        },
      };
      finish(
        projectContext(sample) ? sample : { state: "unavailable", reason: "inconsistent-usage" },
      );
      return;
    }
    if (current.estimate && current.usage && !current.ids.confirm) send("get_state", "confirm");
  }
  return {
    refresh: () => invalidate(true),
    invalidate,
    response,
    dispose() {
      invalidate();
      disposed = true;
      release();
      if (scheduled !== undefined) ports.clearTimeout(scheduled);
    },
  };
}
