import type { Middleware } from "@reduxjs/toolkit";
import { invoke } from "@tauri-apps/api/core";
import type { RootState } from "../store";

// ---------------------------------------------------------------------------
// Action log middleware — DEV MODE ONLY.
//
// Builds a JSONL entry per dispatched action:
//   { ts, appSessionId, type, payload, digest, duration_ms_since_prev }
//
// Writes to `<workspace>/.repohub-gui-state-log/<date>.jsonl` via the Rust
// `append_state_log_line` Tauri command.
//
// Registered only when `import.meta.env.DEV === true`. In production builds
// this middleware is not in the dispatch chain at all.
// ---------------------------------------------------------------------------

/** Stable UUID generated once at app launch so log entries can be grouped. */
let appSessionId: string | null = null;

function getAppSessionId(): string {
  if (!appSessionId) {
    appSessionId = globalThis.crypto.randomUUID();
  }
  return appSessionId;
}

/** Workspace root path — set on first `workspace/loaded` action. */
let workspaceRoot: string | null = null;

/** Duration tracking: timestamp of the previous action. */
let prevTs = 0;

/** Per-slice digest functions, registered by slice. */
const sliceDigests = new Map<string, (state: unknown) => Record<string, unknown>>();

/** Register a slice's digest function for action log entries. */
export function registerSliceLogDigest(
  sliceName: string,
  digest: (state: unknown) => Record<string, unknown>,
) {
  sliceDigests.set(sliceName, digest);
}

/** Actions whose payload is too large or sensitive — logged as metadata only. */
const payloadSerializers = new Map<
  string,
  (payload: unknown) => Record<string, unknown>
>();

/** Register a payload serializer for action type prefixes. */
export function registerPayloadSerializer(
  typePrefix: string,
  serializer: (payload: unknown) => Record<string, unknown>,
) {
  payloadSerializers.set(typePrefix, serializer);
}

// ---------------------------------------------------------------------------
// Built-in serializers — redact high-volume workspace directory payloads
// ---------------------------------------------------------------------------

registerPayloadSerializer("workspace/directoryLoaded", (payload: unknown) => {
  const p = payload as { path?: string; entries?: unknown[] } | undefined;
  return { path: p?.path ?? "?", entryCount: Array.isArray(p?.entries) ? p!.entries!.length : 0 };
});

function serializePayload(type: string, payload: unknown): Record<string, unknown> {
  for (const [prefix, serializer] of payloadSerializers) {
    if (type.startsWith(prefix)) {
      return serializer(payload);
    }
  }
  // Default: log full payload
  if (payload !== undefined && payload !== null) {
    return payload as Record<string, unknown>;
  }
  return {};
}

function buildDigest(state: RootState): Record<string, unknown> {
  const digest: Record<string, unknown> = {};
  for (const [slice, fn] of sliceDigests) {
    const sliceState = (state as Record<string, unknown>)[slice];
    if (sliceState !== undefined) {
      Object.assign(digest, fn(sliceState));
    }
  }
  return digest;
}

/** Actions to exclude from the log entirely. */
const EXCLUDED_PATTERNS: string[] = [
  // Band-aid — see T055 (file-watcher migration).
  // Poll-driven actions from the 3-second polling interval spill into the
  // action log and drown out user-driven signal. Excluded until the
  // filesystem cache moves out of Redux.
  "tabs/refreshOpenCleanTabsFromDisk",
  "workspace/refreshProjectTree",
  "workspace/ensureDirectoryLoaded",
  // Internal thunk lifecycle markers (not user-driven).
  "harness/refreshTouchedFiles",
  "harness/_syncTaskSelection",
];

function shouldSkip(actionType: string): boolean {
  return EXCLUDED_PATTERNS.some((p) => actionType.startsWith(p));
}

async function flushLogLine(line: string) {
  if (!workspaceRoot) return; // Buffer not yet ready — workspace/loaded hasn't fired
  try {
    await invoke("append_state_log_line", { workspaceRoot, line });
  } catch {
    // Never break dispatch on log failure.
  }
}

export const actionLogMiddleware: Middleware<object, RootState> =
  (storeApi) => (next) => (action) => {
    const actionObj = action as { type: string; payload?: unknown };
    const tStart = performance.now();

    const result = next(action);

    // After reducer runs, build and flush log entry.
    if (shouldSkip(actionObj.type)) return result;

    // Resolve workspace root lazily from Redux state — available after
    // the first workspace/loaded action.
    if (!workspaceRoot) {
      const state = storeApi.getState();
      workspaceRoot = state.workspace?.summary?.root ?? null;
    }

    try {
      const now = Date.now();
      const durationMs =
        prevTs > 0 ? Math.round(performance.now() - prevTs) : 0;
      prevTs = tStart;

      const payload = serializePayload(actionObj.type, actionObj.payload);
      const digest = buildDigest(storeApi.getState());

      const entry = {
        ts: new Date(now).toISOString(),
        appSessionId: getAppSessionId(),
        type: actionObj.type,
        payload,
        digest,
        duration_ms_since_prev: durationMs,
      };

      void flushLogLine(JSON.stringify(entry));
    } catch {
      // Never throw from middleware.
    }

    return result;
  };
