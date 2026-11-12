import { piRpcGetAvailableModelsSnapshot } from "../../../services/piRpc";
import type { AvailableModel } from "../../../types/piRpc";

export interface PreparedModelChoices {
  models: AvailableModel[];
  loading: boolean;
  cached: boolean;
  warning: string | null;
}
const EMPTY: PreparedModelChoices = { models: [], loading: true, cached: false, warning: null };
const FRESH_MS = 60_000;
type Source = "general" | "claude-code";
interface Entry {
  key: string;
  enabled: boolean;
  snapshot: PreparedModelChoices;
  listeners: Set<() => void>;
  requests: Map<Source, string>;
  parts: Partial<Record<Source, AvailableModel[]>>;
  errors: Partial<Record<Source, string>>;
  retained: Set<Source>;
  settledAt: number;
}
let current: Entry | undefined;
let sequence = 0;

function publish(entry: Entry) {
  if (entry !== current) return;
  entry.snapshot = {
    models: [...(entry.parts.general ?? []), ...(entry.parts["claude-code"] ?? [])],
    loading: entry.requests.size > 0,
    cached: entry.retained.size > 0,
    warning: Object.values(entry.errors).join(" ") || null,
  };
  for (const listener of entry.listeners) listener();
}
function cancel(entry: Entry) {
  for (const [source, id] of entry.requests) {
    void piRpcGetAvailableModelsSnapshot({ id, source, cancel: true }).catch(() => {});
  }
  entry.requests.clear();
}
function prepare(entry: Entry) {
  const sources: Source[] = entry.enabled ? ["general", "claude-code"] : ["general"];
  entry.retained = new Set(sources.filter((source) => entry.parts[source]?.length));
  for (const source of sources) entry.requests.set(source, `choices-${Date.now()}-${++sequence}`);
  publish(entry);
  for (const [source, id] of entry.requests) {
    void piRpcGetAvailableModelsSnapshot({ id, source })
      .then(
        (value) => {
          if (entry !== current || entry.requests.get(source) !== id) return;
          entry.parts[source] = value.models;
          entry.retained.delete(source);
          const error = value.error || value.claudeCodeError;
          if (error) entry.errors[source] = error;
          else delete entry.errors[source];
        },
        () => {
          if (entry !== current || entry.requests.get(source) !== id) return;
          entry.errors[source] =
            source === "general"
              ? "Model choices unavailable; saved defaults remain unchanged."
              : "Claude Code choices unavailable; check CLI login and connection.";
        },
      )
      .finally(() => {
        if (entry !== current || entry.requests.get(source) !== id) return;
        entry.requests.delete(source);
        if (!entry.requests.size) entry.settledAt = Date.now();
        publish(entry);
      });
  }
}

/** One imperative resource home for non-persisted catalog facts and native IO
 * interests. React reads it directly, never mirrors it into component/Redux state.
 * One context retained, 60s warm reuse, no timers/polling/startup discovery.
 */
export const modelChoices = {
  read(key: string): PreparedModelChoices {
    return current?.key === key ? current.snapshot : EMPTY;
  },
  subscribe(key: string, enabled: boolean, listener: () => void) {
    if (current?.key !== key) {
      if (current) cancel(current);
      current = {
        key,
        enabled,
        snapshot: EMPTY,
        listeners: new Set(),
        requests: new Map(),
        parts: {},
        errors: {},
        retained: new Set(),
        settledAt: 0,
      };
    }
    const entry = current;
    entry.listeners.add(listener);
    if (!entry.requests.size && Date.now() - entry.settledAt >= FRESH_MS) prepare(entry);
    return () => {
      entry.listeners.delete(listener);
      queueMicrotask(() => {
        if (!entry.listeners.size && entry.requests.size) {
          cancel(entry);
          entry.settledAt = 0;
          publish(entry);
        }
      });
    };
  },
  whenReady(key: string, enabled: boolean, signal: AbortSignal): Promise<PreparedModelChoices> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Model-choice interest cancelled", "AbortError"));
        return;
      }
      const check = () => {
        const value = modelChoices.read(key);
        if (value.loading) return;
        release();
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      // A new subscription publishes only loading synchronously; settlement is async.
      const release = modelChoices.subscribe(key, enabled, check);
      const abort = () => {
        release();
        reject(new DOMException("Model-choice interest cancelled", "AbortError"));
      };
      signal.addEventListener("abort", abort, { once: true });
      check();
    });
  },
  invalidate() {
    if (!current) return;
    cancel(current);
    current.parts = {};
    current.errors = {};
    current.retained.clear();
    current.settledAt = 0;
    if (current.listeners.size) prepare(current);
    else current.snapshot = EMPTY;
  },
  refresh() {
    if (!current) return;
    cancel(current);
    current.settledAt = 0;
    if (current.listeners.size) prepare(current);
  },
};
