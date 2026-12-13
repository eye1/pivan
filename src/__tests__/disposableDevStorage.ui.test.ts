import { afterEach, describe, expect, it, vi } from "vitest";

const filters = "pivan.kanban-filters";
const autostart = "pivan.guided-create-autostart";
const legacy = "repohub-gui.sidebar-width";

async function boot(dev: boolean, startToken?: string) {
  vi.resetModules();
  vi.stubEnv("DEV", dev);
  vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", startToken);
  await import("../app/resetDisposableDevStorage");
}

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe("disposable dev WebView storage", () => {
  it("clears the whole origin once per fresh start, even when reusing the origin", async () => {
    localStorage.setItem(filters, '{"selectedLaneIds":["qa","done"]}');
    localStorage.setItem(legacy, "280");
    await boot(true, "first-start");
    expect(localStorage.getItem(filters)).toBeNull();
    expect(localStorage.getItem(legacy)).toBeNull();

    localStorage.setItem(filters, '{"selectedLaneIds":["qa","done"]}');
    localStorage.setItem(autostart, "true");
    await boot(true, "first-start");
    expect(localStorage.getItem(filters)).toContain("done");
    expect(localStorage.getItem(autostart)).toBe("true");

    await boot(true, "next-start");
    expect(localStorage.getItem(filters)).toBeNull();
    expect(localStorage.getItem(autostart)).toBeNull();
  });

  it.each([
    ["unsignalled development launch or relaunch", true, undefined],
    ["release launch even with a token", false, "unexpected-start"],
  ] as const)("keeps preferences on %s", async (_scenario, dev, token) => {
    localStorage.setItem(autostart, "true");
    await boot(dev, token);
    expect(localStorage.getItem(autostart)).toBe("true");
    expect(localStorage.length).toBe(1);
  });
});
