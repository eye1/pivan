// Demo transport installation (T1896). Reached only through the dev-only,
// demo-signalled dynamic import in services/nativeTransport.
import {
  createDemoTransport,
  createUnavailableDemoTransport,
  type DemoIdentity,
} from "./demoTransport";
import { validateDemoMock } from "./mockFormat";
import type { DemoTransport, NativeTransport } from "../services/nativeTransport";

/** Served only by the development server of a launcher-admitted demo run. */
export const DEMO_MOCK_URL = "/__pivan_demo/mock.json";

export async function installDemoTransport(real: NativeTransport): Promise<DemoTransport> {
  try {
    const response = await fetch(DEMO_MOCK_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    const served = (await response.json()) as { mock: unknown; identity: DemoIdentity };
    const mock = validateDemoMock(served.mock, served.identity?.base?.name ?? "served mock");
    return createDemoTransport(real, mock, served.identity);
  } catch (error) {
    // Fail closed: every data call rejects; nothing falls back to the backend.
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[demo] demo mock unavailable: ${reason}`);
    return createUnavailableDemoTransport(real, reason);
  }
}
