// Scripted demo transport (T1896). Serves native invoke/listen/emit from a
// validated demo mock. Calls without a mock reject and are recorded; only the
// named passthrough allowlist below ever reaches the real backend.
import {
  DEMO_LOAD_SCRIPT,
  selectDemoResponse,
  type DemoMock,
  type DemoResponse,
  type DemoSource,
} from "./mockFormat";
import type {
  DemoTransport,
  DemoTransportStatus,
  EventCallback,
  NativeTransport,
  UnlistenFn,
} from "../services/nativeTransport";

/**
 * Non-data commands needed to run and capture a demo. Everything else must be
 * mocked. Window and plugin (opener/dialog) calls use Tauri directly and are
 * outside this seam by design.
 */
/** @public Named passthrough allowlist; reported by demo-status and asserted by tests. */
export const DEMO_PASSTHROUGH_COMMANDS: Readonly<Record<string, string>> = {
  complete_dev_bridge_command: "returns bridge command results to the local bridge client",
  write_self_screenshot: "writes capture-self PNGs into the run's screenshot folder",
  capture_native_snapshot: "captures the development app's own native WebView",
  get_about_info: "launcher readiness checks the isolated instance identity",
};

/** @public Named passthrough allowlist; reported by demo-status and asserted by tests. */
export const DEMO_PASSTHROUGH_CHANNELS: Readonly<Record<string, string>> = {
  "pivan-dev-bridge": "receives bridge commands that drive the demo",
  "native-edit-menu-action": "native Edit menu Select All routing; carries no data",
};

/** Emits are UI-to-native notifications; only this non-data one passes through. */
const DEMO_PASSTHROUGH_EMITS: ReadonlySet<string> = new Set(["native-edit-menu-state"]);

const MAX_UNMOCKED_RECORDS = 200;

export interface DemoIdentity {
  base: DemoSource | null;
  overlays: DemoSource[];
}

interface DemoTimers {
  setTimeout(callback: () => void, ms: number): unknown;
}

type Handler = EventCallback<unknown>;

export function createDemoTransport(
  real: NativeTransport,
  mock: DemoMock,
  identity: DemoIdentity,
  timers: DemoTimers = { setTimeout: (callback, ms) => window.setTimeout(callback, ms) },
): DemoTransport {
  const handlers = new Map<string, Set<Handler>>();
  const pending = new Map<string, unknown[]>();
  const sequenceIndex = new Map<string, number>();
  const unmocked: Array<{ kind: "invoke" | "listen" | "emit"; name: string; count: number }> = [];
  let eventId = 0;

  function recordUnmocked(kind: "invoke" | "listen" | "emit", name: string): Error {
    const existing = unmocked.find((item) => item.kind === kind && item.name === name);
    if (existing) existing.count += 1;
    else if (unmocked.length < MAX_UNMOCKED_RECORDS) unmocked.push({ kind, name, count: 1 });
    const label = kind === "invoke" ? name : `${kind} ${name}`;
    console.warn(`[demo] demo mock missing: ${label}`);
    return new Error(`demo mock missing: ${label}`);
  }

  function after<T>(delayMs: number | undefined, produce: () => T): Promise<T> {
    if (!delayMs) return Promise.resolve().then(produce);
    return new Promise((resolve, reject) => {
      timers.setTimeout(() => {
        try {
          resolve(produce());
        } catch (error) {
          reject(error);
        }
      }, delayMs);
    });
  }

  function respond(cmd: string, response: DemoResponse): Promise<unknown> {
    return after(response.delayMs, () => {
      if ("error" in response) throw response.error;
      if ("value" in response) return structuredClone(response.value);
      const index = sequenceIndex.get(cmd) ?? 0;
      sequenceIndex.set(cmd, index + 1);
      // The last response repeats once the sequence is exhausted.
      return structuredClone(response.sequence[Math.min(index, response.sequence.length - 1)]);
    });
  }

  function deliver(channel: string, payload: unknown) {
    const listeners = handlers.get(channel);
    if (!listeners || listeners.size === 0) {
      // Buffer until the app subscribes, so load-time facts are never lost.
      pending.set(channel, [...(pending.get(channel) ?? []), payload]);
      return;
    }
    eventId += 1;
    const event = { event: channel, id: eventId, payload: structuredClone(payload) };
    listeners.forEach((handler) => handler(event as Parameters<Handler>[0]));
  }

  function runScript(name: string): ReturnType<DemoTransport["runScript"]> {
    const steps = mock.scripts[name];
    if (!steps) return { ok: false, error: `unknown demo script: ${name}` };
    let elapsed = 0;
    for (const step of steps) {
      elapsed += step.delayMs ?? 0;
      if (elapsed === 0) deliver(step.channel, step.payload);
      else timers.setTimeout(() => deliver(step.channel, step.payload), elapsed);
    }
    return { ok: true, steps: steps.length };
  }

  const transport: DemoTransport = {
    invoke<T>(cmd: string, args?: unknown, options?: unknown): Promise<T> {
      if (Object.prototype.hasOwnProperty.call(DEMO_PASSTHROUGH_COMMANDS, cmd))
        return real.invoke<T>(cmd, args as never, options as never);
      const response = selectDemoResponse(mock.commands[cmd], args);
      if (!response) return Promise.reject(recordUnmocked("invoke", cmd));
      return respond(cmd, response) as Promise<T>;
    },
    listen<T>(channel: string, handler: EventCallback<T>, options?: unknown) {
      if (Object.prototype.hasOwnProperty.call(DEMO_PASSTHROUGH_CHANNELS, channel))
        return real.listen<T>(channel, handler, options as never);
      if (!mock.channels.includes(channel))
        return Promise.reject(recordUnmocked("listen", channel));
      const listeners = handlers.get(channel) ?? new Set<Handler>();
      handlers.set(channel, listeners);
      listeners.add(handler as Handler);
      const queued = pending.get(channel);
      if (queued) {
        pending.delete(channel);
        queueMicrotask(() => queued.forEach((payload) => deliver(channel, payload)));
      }
      const unlisten: UnlistenFn = () => {
        listeners.delete(handler as Handler);
      };
      return Promise.resolve(unlisten);
    },
    emit(event: string, payload?: unknown) {
      if (DEMO_PASSTHROUGH_EMITS.has(event)) return real.emit(event, payload);
      return Promise.reject(recordUnmocked("emit", event));
    },
    status(): DemoTransportStatus {
      return {
        active: true,
        mock: {
          ...identity,
          commands: Object.keys(mock.commands).length,
          channels: mock.channels.length,
          scripts: Object.keys(mock.scripts),
        },
        passthrough: {
          commands: Object.keys(DEMO_PASSTHROUGH_COMMANDS),
          channels: Object.keys(DEMO_PASSTHROUGH_CHANNELS),
        },
        unmocked: unmocked.map((item) => ({ ...item })),
      };
    },
    runScript,
  };
  if (mock.scripts[DEMO_LOAD_SCRIPT]) runScript(DEMO_LOAD_SCRIPT);
  return transport;
}

/** A transport that rejects every data call when the composed mock is unavailable. */
export function createUnavailableDemoTransport(real: NativeTransport, reason: string) {
  const transport = createDemoTransport(
    real,
    { schema: "pivan.demo-mock.v1", commands: {}, channels: [], scripts: {} },
    { base: null, overlays: [] },
  );
  const status = transport.status;
  return {
    ...transport,
    status: () => ({ ...status(), mock: { unavailable: reason } }),
  } satisfies DemoTransport;
}
