import {
  createDemoTransport,
  createUnavailableDemoTransport,
  type DemoIdentity,
} from "./demoTransport";
import { validateDemoMock } from "./mockFormat";
import type { DemoTransport, NativeTransport } from "../services/nativeTransport";

export const DEMO_MOCK_URL = "/__pivan_demo/mock.json";

export function presentDemoWindow(win: Window = window): void {
  const doc = win.document;
  Object.defineProperty(doc, "visibilityState", { configurable: true, get: () => "visible" });
  Object.defineProperty(doc, "hidden", { configurable: true, get: () => false });
  let nextFrame = 0;
  const pending = new Map<number, ReturnType<typeof setTimeout>>();
  win.requestAnimationFrame = (callback) => {
    const id = (nextFrame += 1);
    pending.set(
      id,
      setTimeout(() => {
        pending.delete(id);
        callback(win.performance.now());
      }, FRAME_MS),
    );
    return id;
  };
  win.cancelAnimationFrame = (id) => {
    clearTimeout(pending.get(id));
    pending.delete(id);
  };
}

const FRAME_MS = 16;

export async function installDemoTransport(real: NativeTransport): Promise<DemoTransport> {
  presentDemoWindow();
  try {
    const response = await fetch(DEMO_MOCK_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    const served = (await response.json()) as { mock: unknown; identity: DemoIdentity };
    const mock = validateDemoMock(served.mock, served.identity?.base?.name ?? "served mock");
    return createDemoTransport(real, mock, served.identity);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[demo] demo mock unavailable: ${reason}`);
    return createUnavailableDemoTransport(real, reason);
  }
}
