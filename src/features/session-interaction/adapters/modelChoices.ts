import { piRpcGetAvailableModelsSnapshot } from "../../../services/piRpc";
import type { AvailableModel } from "../../../types/piRpc";

export interface PreparedModelChoices {
  models: AvailableModel[];
  loading: boolean;
  cached: boolean;
  warning: string | null;
}
const EMPTY: PreparedModelChoices = { models: [], loading: true, cached: false, warning: null };
type Source = "general" | "claude-code";
interface Entry {
  key: string;
  enabled: boolean;
  workspace: string;
  snapshot: PreparedModelChoices;
  listeners: Set<() => void>;
  requests: Map<Source, string>;
  parts: Partial<Record<Source, AvailableModel[]>>;
  errors: Partial<Record<Source, string>>;
  retained: Set<Source>;
  successful: Set<Source>;
}
let current: Entry | undefined;
let sequence = 0;
let refreshRevision = 0;

function publish(entry: Entry) {
  if (entry !== current) return;
  entry.snapshot = {
    models: [...(entry.parts.general ?? []), ...(entry.parts["claude-code"] ?? [])],
    loading: entry.requests.size > 0,
    cached: entry.retained.size > 0,
    warning: [...new Set(Object.values(entry.errors))].filter(Boolean).join(" ") || null,
  };
  for (const listener of entry.listeners) listener();
}
const ignoreCancellationFailureForRetiredEntry = () => undefined;

function cancel(entry: Entry) {
  for (const [source, id] of entry.requests) {
    void piRpcGetAvailableModelsSnapshot({ id, source, cancel: true }).catch(
      ignoreCancellationFailureForRetiredEntry,
    );
  }
  entry.requests.clear();
}
function prepare(entry: Entry) {
  const sources: Source[] = entry.enabled ? ["general", "claude-code"] : ["general"];
  const requests = sources
    .filter((source) => !entry.successful.has(source) && !entry.requests.has(source))
    .map((source) => [source, `choices-${Date.now()}-${++sequence}`] as const);
  for (const [source, id] of requests) {
    if (entry.parts[source]) entry.retained.add(source);
    entry.requests.set(source, id);
  }
  publish(entry);
  for (const [source, id] of requests) {
    void piRpcGetAvailableModelsSnapshot({ id, source })
      .then(
        (value) => {
          if (entry !== current || entry.requests.get(source) !== id) return;
          const error = value.error || value.claudeCodeError;
          if (error) entry.errors[source] = error;
          else {
            entry.parts[source] = value.models;
            entry.successful.add(source);
            entry.retained.delete(source);
            delete entry.errors[source];
          }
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
        publish(entry);
      });
  }
}

export const modelChoices = {
  read(key: string): PreparedModelChoices {
    return current?.key === key ? current.snapshot : EMPTY;
  },
  subscribe(key: string, enabled: boolean, listener: () => void, workspace = key) {
    if (current?.key !== key) {
      const previous = current;
      if (previous) cancel(previous);
      const keepGeneral = previous?.workspace === workspace;
      current = {
        key,
        enabled,
        workspace,
        snapshot: EMPTY,
        listeners: new Set(),
        requests: new Map(),
        parts: keepGeneral ? { general: previous.parts.general } : {},
        errors: keepGeneral ? { general: previous.errors.general } : {},
        retained: new Set(keepGeneral && previous.retained.has("general") ? ["general"] : []),
        successful: new Set(keepGeneral && previous.successful.has("general") ? ["general"] : []),
      };
    }
    const entry = current;
    entry.listeners.add(listener);
    if (entry.listeners.size === 1) prepare(entry);
    return () => {
      entry.listeners.delete(listener);
      queueMicrotask(() => {
        if (!entry.listeners.size && entry.requests.size) {
          cancel(entry);
          publish(entry);
        }
      });
    };
  },
  whenReady(
    key: string,
    enabled: boolean,
    signal: AbortSignal,
    workspace = key,
  ): Promise<PreparedModelChoices> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Model-choice interest cancelled", "AbortError"));
        return;
      }
      let subscribed = false;
      const check = () => {
        if (!subscribed) return;
        const value = modelChoices.read(key);
        if (value.loading) return;
        release();
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const release = modelChoices.subscribe(key, enabled, check, workspace);
      const abort = () => {
        release();
        reject(new DOMException("Model-choice interest cancelled", "AbortError"));
      };
      signal.addEventListener("abort", abort, { once: true });
      subscribed = true;
      check();
    });
  },
  invalidate() {
    if (!current) return;
    cancel(current);
    current.parts = {};
    current.errors = {};
    current.retained.clear();
    current.successful.clear();
    const entry = current;
    entry.snapshot = EMPTY;
    for (const listener of entry.listeners) listener();
    queueMicrotask(() => {
      if (entry === current && entry.listeners.size) prepare(entry);
    });
  },
  refreshRevision: () => refreshRevision,
  refresh() {
    refreshRevision++;
    if (!current) return;
    cancel(current);
    current.successful.clear();
    if (current.listeners.size) prepare(current);
    else {
      current.retained = new Set(Object.keys(current.parts) as Source[]);
      publish(current);
    }
  },
};
