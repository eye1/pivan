import { describe, expect, it, vi } from "vitest";
import { parseDemoScene } from "../demo/sceneFormat";
import {
  buildManifest,
  expectedFullPageSize,
  fitWindow,
  pngSize,
  runScene,
  SceneRunError,
  stepCommand,
  type BridgeCall,
  type BridgeReply,
} from "../demo/sceneRunner";

const scene = parseDemoScene(
  {
    schemaVersion: 1,
    steps: [
      { scenePatch: [{ type: "uiPrefs/cockpitShown" }] },
      { runScript: "live" },
      { bridge: "set-input-value", selector: ".in", value: "hello", index: 1 },
      { bridge: "scroll-selector", selector: ".list", scrollTop: 40 },
      { waitForSelector: ".card", timeoutMs: 2000 },
      { waitForText: "Done", selector: ".log", timeoutMs: 3000 },
      { capture: "full", settleMs: 100 },
      { capture: "part", selector: ".card" },
    ],
  },
  "scene.json",
);

const sleep = vi.fn(async () => {});

const ok = (result: Record<string, unknown> = {}): BridgeReply => ({
  status: 200,
  result: { ok: true, ...result },
});

/** A fake bridge: a 1440x920 CSS window on a 2x display unless a command is scripted to fail. */
function fakeBridge(
  fail: (command: Record<string, unknown>) => BridgeReply | null = () => null,
  maxCssWidth = 4000,
) {
  const log: Record<string, unknown>[] = [];
  let width = 1000;
  const call: BridgeCall = vi.fn(async (command) => {
    log.push(command);
    const failed = fail(command);
    if (failed) return failed;
    switch (command.type) {
      case "demo-status":
        return ok({ active: true });
      case "demo-capture":
        return ok({ captureMethod: command.method === "native" ? "native-webkit" : "self-dom" });
      case "set-window-bounds":
        width = Math.min(Number(command.width) / 2, maxCssWidth);
        return ok();
      case "get-window-bounds":
        return ok({
          bounds: { width: width * 2, height: 1840 },
          layout: { devicePixelRatio: 2, viewportWidth: width },
        });
      default:
        return ok();
    }
  });
  return { call, log };
}

describe("scene step commands", () => {
  const stage = (name: string) => `/stage/s-${name}.png`;
  it("maps each step to its bridge command", () => {
    const commands = scene.steps.map((step) => stepCommand(step, scene, stage));
    expect(commands.map((command) => command.type)).toEqual([
      "demo-scene-patch",
      "demo-run-script",
      "set-input-value",
      "scroll-selector",
      "wait-for-selector",
      "wait-for-text",
      "demo-capture",
      "demo-capture",
    ]);
    expect(commands[2]).toEqual({
      type: "set-input-value",
      selector: ".in",
      index: 1,
      value: "hello",
    });
    expect(commands[3]).toMatchObject({ scrollTop: 40, scrollLeft: 0 });
    expect(commands[5]).toMatchObject({ text: "Done", selector: ".log", timeoutMs: 3000 });
    expect(commands[6]).toEqual({
      type: "demo-capture",
      out: "/stage/s-full.png",
      scale: 2,
      method: "native",
      responseTimeoutMs: 60000,
    });
    expect(commands[7]).toMatchObject({ selector: ".card" });
    expect(commands[7]).not.toHaveProperty("settleMs");
  });
});

describe("window fit", () => {
  it("resizes in physical pixels from the display's pixel ratio and verifies the result", async () => {
    const { call, log } = fakeBridge();
    await fitWindow(call, { width: 1440, height: 920, scale: 2 });
    expect(log.find((command) => command.type === "set-window-bounds")).toEqual({
      type: "set-window-bounds",
      width: 2880,
      height: 1840,
    });
  });

  it("fails when the OS clamps the window below the requested size", async () => {
    const { call } = fakeBridge(() => null, 1600);
    await expect(fitWindow(call, { width: 3000, height: 920, scale: 2 })).rejects.toThrow(
      /instead of 3000x920/,
    );
  });
});

describe("running a scene", () => {
  it("runs the steps in order after the demo and ready checks, returning the captures", async () => {
    const { call, log } = fakeBridge();
    const captures = await runScene(scene, call, { stage: (name) => `/stage/${name}.png`, sleep });
    expect(log.map((command) => command.type)).toEqual([
      "demo-status",
      "wait-for-selector",
      "get-window-bounds",
      "set-window-bounds",
      "get-window-bounds",
      "demo-scene-patch",
      "demo-run-script",
      "set-input-value",
      "scroll-selector",
      "wait-for-selector",
      "wait-for-text",
      "demo-capture",
      "demo-capture",
    ]);
    expect(captures).toEqual([
      { name: "full", path: "/stage/full.png", fullPage: true, captureMethod: "native-webkit" },
      { name: "part", path: "/stage/part.png", fullPage: false, captureMethod: "native-webkit" },
    ]);
  });

  it("requests and carries the verified window method and per-capture override", async () => {
    const scene = parseDemoScene(
      {
        schemaVersion: 1,
        window: { method: "self-dom" },
        steps: [{ capture: "dom" }, { capture: "webkit", method: "native" }],
      },
      "scene.json",
    );
    const { call, log } = fakeBridge();
    const captures = await runScene(scene, call, { stage: (name) => name, sleep });
    expect(
      log.filter((command) => command.type === "demo-capture").map(({ method }) => method),
    ).toEqual(["self-dom", "native"]);
    expect(captures.map(({ captureMethod }) => captureMethod)).toEqual([
      "self-dom",
      "native-webkit",
    ]);
  });

  it.each([undefined, "self-dom"])(
    "refuses an unverified native result labelled %s",
    async (captureMethod) => {
      const { call, log } = fakeBridge((command) =>
        command.type === "demo-capture" ? ok({ captureMethod }) : null,
      );
      await expect(runScene(scene, call, { stage: (name) => name, sleep })).rejects.toThrow(
        `step 6: demo-capture: expected native-webkit, got ${captureMethod}`,
      );
      expect(log.filter((command) => command.type === "demo-capture")).toHaveLength(1);
    },
  );

  it("waits each capture's settle time before capturing, from the runner and not the app", async () => {
    const { call, log } = fakeBridge();
    const order: string[] = [];
    const slept = vi.fn(async (ms: number) => {
      order.push(`sleep ${ms}`);
    });
    const traced: BridgeCall = async (command) => {
      if (command.type === "demo-capture") order.push("capture");
      return call(command);
    };
    await runScene(scene, traced, { stage: (name) => name, sleep: slept });
    expect(order).toEqual(["sleep 100", "capture", "sleep 400", "capture"]);
    expect(log.filter((command) => "settleMs" in command)).toEqual([]);
  });

  it("stops at the first failing step with its index and the bridge error", async () => {
    const { call, log } = fakeBridge((command) =>
      command.type === "wait-for-text"
        ? { status: 409, result: { ok: false, error: "text wait timed out" } }
        : null,
    );
    const error = await runScene(scene, call, { stage: (name) => name, sleep }).catch((e) => e);
    expect(error).toBeInstanceOf(SceneRunError);
    expect(error.stepIndex).toBe(5);
    expect(error.message).toBe("step 5: wait-for-text: text wait timed out");
    expect(log.some((command) => command.type === "demo-capture")).toBe(false);
  });

  it("refuses a run that is not demo-admitted before touching the window or the steps", async () => {
    const { call, log } = fakeBridge((command) =>
      command.type === "demo-status"
        ? {
            status: 409,
            result: { ok: false, error: "demo mode is not active: start the app with demo:open" },
          }
        : null,
    );
    await expect(runScene(scene, call, { stage: (name) => name, sleep })).rejects.toThrow(
      /not a demo-admitted run \(demo-status: demo mode is not active/,
    );
    expect(log.map((command) => command.type)).toEqual(["demo-status"]);
  });

  it("refuses an app that answers demo-status but is not active", async () => {
    const { call } = fakeBridge((command) =>
      command.type === "demo-status" ? ok({ active: false }) : null,
    );
    await expect(runScene(scene, call, { stage: (name) => name, sleep })).rejects.toThrow(
      /not in demo mode/,
    );
  });

  it("reports a transport failure as a run error for that step", async () => {
    const call: BridgeCall = async (command) => {
      if (command.type === "demo-run-script") throw new Error("connect ECONNREFUSED");
      return command.type === "demo-status"
        ? ok({ active: true })
        : ok({
            bounds: { width: 2880, height: 1840 },
            layout: { devicePixelRatio: 2, viewportWidth: 1440 },
          });
    };
    await expect(runScene(scene, call, { stage: (name) => name, sleep })).rejects.toThrow(
      "step 1: demo-run-script: connect ECONNREFUSED",
    );
  });
});

describe("capture verification and manifest", () => {
  function png(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
  }

  it("reads PNG dimensions and rejects non-PNG bytes", () => {
    expect(pngSize(png(2880, 1840))).toEqual({ width: 2880, height: 1840 });
    expect(pngSize(new Uint8Array(40))).toBeNull();
    expect(pngSize(new Uint8Array(4))).toBeNull();
  });

  it("expects a full-page capture of window size times scale", () => {
    expect(expectedFullPageSize({ width: 1440, height: 920, scale: 2 })).toEqual({
      width: 2880,
      height: 1840,
    });
  });

  it("builds a manifest carrying hashes, sizes and the actual method", () => {
    const manifest = buildManifest({
      scene: { name: "board", sha256: "a" },
      mock: { base: { name: "demo/mocks/base.ts", sha256: "b" }, overlays: [] },
      sourceRevision: "abc",
      sourceDirty: false,
      window: { width: 1440, height: 920, scale: 2 },
      captures: [
        {
          name: "board",
          file: "board.png",
          sha256: "c",
          bytes: 42,
          width: 2880,
          height: 1840,
          fullPage: true,
          captureMethod: "native-webkit",
        },
      ],
    });
    expect(manifest.schema).toBe("pivan.demo-scene-manifest.v1");
    expect(manifest.captures[0].captureMethod).toBe("native-webkit");
    expect(JSON.stringify(manifest)).not.toMatch(/\/Users\//);
  });
});
