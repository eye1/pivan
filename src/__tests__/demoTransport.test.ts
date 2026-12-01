import { describe, expect, it, vi } from "vitest";
import {
  createDemoTransport,
  createUnavailableDemoTransport,
  DEMO_PASSTHROUGH_CHANNELS,
  DEMO_PASSTHROUGH_COMMANDS,
} from "../demo/demoTransport";
import type { DemoMock } from "../demo/mockFormat";
import type { NativeTransport } from "../services/nativeTransport";

function realTransport() {
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => "real");
  const listen = vi.fn(async (..._args: unknown[]) => () => {});
  const emit = vi.fn(async (..._args: unknown[]) => {});
  const transport = { invoke, listen, emit } as unknown as NativeTransport;
  return Object.assign(transport, { invoke, listen, emit });
}

function mock(overrides: Partial<DemoMock> = {}): DemoMock {
  return {
    schema: "pivan.demo-mock.v1",
    commands: {
      scan_current_workspace: { value: { root: "/demo/workspace", epics: [] } },
      read_workspace_file: {
        cases: [{ match: { path: "/demo/a.md" }, value: "A" }],
        default: { value: "fallback" },
      },
      read_log_tail: { sequence: ["first", "second"] },
      run_pi_readiness_check: { error: "scripted failure" },
    },
    channels: ["pi-rpc:response"],
    scripts: {
      live: [
        { channel: "pi-rpc:response", payload: { n: 1 } },
        { channel: "pi-rpc:response", payload: { n: 2 }, delayMs: 50 },
      ],
    },
    ...overrides,
  };
}

const identity = { base: { name: "base.json", sha256: "abc" }, overlays: [] };

describe("demo transport", () => {
  it("serves mocked commands without touching the backend", async () => {
    const real = realTransport();
    const transport = createDemoTransport(real, mock(), identity);
    await expect(transport.invoke("scan_current_workspace")).resolves.toEqual({
      root: "/demo/workspace",
      epics: [],
    });
    expect(real.invoke).not.toHaveBeenCalled();
  });

  it("selects by arguments, falls back to the default and repeats the last sequence item", async () => {
    const transport = createDemoTransport(realTransport(), mock(), identity);
    await expect(transport.invoke("read_workspace_file", { path: "/demo/a.md" })).resolves.toBe(
      "A",
    );
    await expect(transport.invoke("read_workspace_file", { path: "/demo/b.md" })).resolves.toBe(
      "fallback",
    );
    const reads = [];
    for (let index = 0; index < 3; index += 1) reads.push(await transport.invoke("read_log_tail"));
    expect(reads).toEqual(["first", "second", "second"]);
  });

  it("returns isolated copies so callers cannot mutate the mock", async () => {
    const transport = createDemoTransport(realTransport(), mock(), identity);
    const first = await transport.invoke<{ epics: unknown[] }>("scan_current_workspace");
    first.epics.push("mutated");
    const second = await transport.invoke<{ epics: unknown[] }>("scan_current_workspace");
    expect(second.epics).toEqual([]);
  });

  it("rejects scripted errors like a native command error", async () => {
    const transport = createDemoTransport(realTransport(), mock(), identity);
    await expect(transport.invoke("run_pi_readiness_check")).rejects.toBe("scripted failure");
  });

  it("fails closed for a missing mock and records it once with a count", async () => {
    const real = realTransport();
    const transport = createDemoTransport(real, mock(), identity);
    await expect(transport.invoke("git_push_everything")).rejects.toThrow(
      "demo mock missing: git_push_everything",
    );
    await expect(transport.invoke("git_push_everything")).rejects.toThrow();
    await expect(transport.listen("file-watcher-failed", () => {})).rejects.toThrow(
      "demo mock missing: listen file-watcher-failed",
    );
    await expect(transport.emit("anything")).rejects.toThrow("demo mock missing: emit anything");
    expect(real.invoke).not.toHaveBeenCalled();
    expect(real.listen).not.toHaveBeenCalled();
    expect(real.emit).not.toHaveBeenCalled();
    expect(transport.status().unmocked).toEqual([
      { kind: "invoke", name: "git_push_everything", count: 2 },
      { kind: "listen", name: "file-watcher-failed", count: 1 },
      { kind: "emit", name: "anything", count: 1 },
    ]);
  });

  it("passes only the named allowlist through, even when a mock exists", async () => {
    const real = realTransport();
    const transport = createDemoTransport(
      real,
      mock({ commands: { write_self_screenshot: { value: "mocked" } } }),
      identity,
    );
    await expect(
      transport.invoke("write_self_screenshot", { outputPath: "/x.png", pngDataUrl: "data:" }),
    ).resolves.toBe("real");
    expect(real.invoke).toHaveBeenCalledWith(
      "write_self_screenshot",
      { outputPath: "/x.png", pngDataUrl: "data:" },
      undefined,
    );
    const request = { outputPath: "/x.png", request: { scale: 2 } };
    await expect(transport.invoke("capture_native_snapshot", request)).resolves.toBe("real");
    expect(real.invoke).toHaveBeenCalledWith("capture_native_snapshot", request, undefined);
    const handler = () => {};
    await transport.listen("pivan-dev-bridge", handler);
    expect(real.listen).toHaveBeenCalledWith("pivan-dev-bridge", handler, undefined);
    await transport.emit("native-edit-menu-state", { selectAll: true });
    expect(real.emit).toHaveBeenCalledWith("native-edit-menu-state", { selectAll: true });
  });

  it("documents a reason for every passthrough entry", () => {
    for (const reason of [
      ...Object.values(DEMO_PASSTHROUGH_COMMANDS),
      ...Object.values(DEMO_PASSTHROUGH_CHANNELS),
    ])
      expect(reason.length).toBeGreaterThan(10);
  });

  it("delivers scripted events in order and stops after unlisten", async () => {
    const timers: Array<{ callback: () => void; ms: number }> = [];
    const transport = createDemoTransport(realTransport(), mock(), identity, {
      setTimeout: (callback, ms) => timers.push({ callback, ms }),
    });
    const received: unknown[] = [];
    const unlisten = await transport.listen<{ n: number }>("pi-rpc:response", (event) =>
      received.push(event.payload),
    );
    expect(transport.runScript("live")).toEqual({ ok: true, steps: 2 });
    expect(received).toEqual([{ n: 1 }]);
    expect(timers.map((timer) => timer.ms)).toEqual([50]);
    timers[0].callback();
    expect(received).toEqual([{ n: 1 }, { n: 2 }]);
    unlisten();
    transport.runScript("live");
    expect(received).toHaveLength(2);
    expect(transport.runScript("missing")).toEqual({
      ok: false,
      error: "unknown demo script: missing",
    });
  });

  it("buffers load-script events until the app subscribes", async () => {
    const transport = createDemoTransport(
      realTransport(),
      mock({ scripts: { load: [{ channel: "pi-rpc:response", payload: "boot" }] } }),
      identity,
    );
    const received: unknown[] = [];
    await transport.listen("pi-rpc:response", (event) => received.push(event.payload));
    await Promise.resolve();
    expect(received).toEqual(["boot"]);
  });

  it("reports identity, passthrough and counts in status", () => {
    const status = createDemoTransport(realTransport(), mock(), identity).status();
    expect(status).toMatchObject({
      active: true,
      mock: { base: { name: "base.json" }, commands: 4, channels: 1, scripts: ["live"] },
      passthrough: {
        commands: Object.keys(DEMO_PASSTHROUGH_COMMANDS),
        channels: Object.keys(DEMO_PASSTHROUGH_CHANNELS),
      },
      unmocked: [],
    });
  });

  it("rejects every data call when the composed mock is unavailable", async () => {
    const real = realTransport();
    const transport = createUnavailableDemoTransport(real, "403 not admitted");
    await expect(transport.invoke("scan_current_workspace")).rejects.toThrow(
      "demo mock missing: scan_current_workspace",
    );
    expect(real.invoke).not.toHaveBeenCalled();
    expect(transport.status().mock).toEqual({ unavailable: "403 not admitted" });
  });
});
