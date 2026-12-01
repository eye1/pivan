// The single frontend seam for native invoke/listen/emit (T1896). Services and
// adapters import from here, never from @tauri-apps/api/core|event directly.
//
// Ordinary runs call Tauri with the caller's exact arguments. Only a development
// build launched with the explicit demo signal loads the scripted demo transport;
// `import.meta.env.DEV` is statically false in production builds, so the demo
// module and its mocks are not part of the release bundle.
import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import {
  emit as tauriEmit,
  listen as tauriListen,
  type EventCallback,
  type EventName,
  type Options,
  type UnlistenFn,
} from "@tauri-apps/api/event";

export type { EventCallback, UnlistenFn };

type InvokeParameters = [cmd: string, args?: InvokeArgs, options?: InvokeOptions];
type ListenParameters<T> = [event: EventName, handler: EventCallback<T>, options?: Options];
type EmitParameters = [event: string, payload?: unknown];

/** The native calls the demo transport replaces or passes through. */
export interface NativeTransport {
  invoke<T>(...args: InvokeParameters): Promise<T>;
  listen<T>(...args: ListenParameters<T>): Promise<UnlistenFn>;
  emit(...args: EmitParameters): Promise<void>;
}

/** Diagnostic snapshot reported by the demo-status bridge command. */
export interface DemoTransportStatus {
  active: true;
  mock: unknown;
  passthrough: { commands: string[]; channels: string[] };
  unmocked: unknown[];
}

export interface DemoTransport extends NativeTransport {
  status(): DemoTransportStatus;
  runScript(name: string): { ok: true; steps: number } | { ok: false; error: string };
}

// Referenced lazily: test doubles of the Tauri modules may omit unused exports.
const realTransport: NativeTransport = {
  invoke: <T>(...args: InvokeParameters) => tauriInvoke<T>(...args),
  listen: <T>(...args: ListenParameters<T>) => tauriListen<T>(...args),
  emit: (...args: EmitParameters) => tauriEmit(...args),
};

const demoTransport: Promise<DemoTransport> | null =
  import.meta.env.DEV && import.meta.env.VITE_PIVAN_DEMO === "1"
    ? import("../demo/install").then((module) => module.installDemoTransport(realTransport))
    : null;

export function invoke<T>(...args: InvokeParameters): Promise<T> {
  if (demoTransport) return demoTransport.then((transport) => transport.invoke<T>(...args));
  return tauriInvoke<T>(...args);
}

export function listen<T>(...args: ListenParameters<T>): Promise<UnlistenFn> {
  if (demoTransport) return demoTransport.then((transport) => transport.listen<T>(...args));
  return tauriListen<T>(...args);
}

export function emit(...args: EmitParameters): Promise<void> {
  if (demoTransport) return demoTransport.then((transport) => transport.emit(...args));
  return tauriEmit(...args);
}

/** Null outside an admitted demo run; demo bridge commands refuse on null. */
export function activeDemoTransport(): Promise<DemoTransport> | null {
  return demoTransport;
}
