// Demo scene runner core (T1897). Orchestration only: every effect (HTTP to the
// bridge, files, launching, stopping) is injected, so the steps, the window fit,
// size checks and the manifest are tested without an app. The Node entry
// `scripts/demo_scene.mjs` supplies the real effects.
import type { DemoScene, SceneStep } from "./sceneFormat.ts";

/** One bridge answer: the HTTP status and the frontend's result envelope. */
export interface BridgeReply {
  status: number;
  result?: { ok?: boolean; error?: string; [key: string]: unknown };
}

export type BridgeCall = (command: Record<string, unknown>) => Promise<BridgeReply>;

/** A failed run step, with the zero-based step index (null for setup before the steps). */
export class SceneRunError extends Error {
  readonly stepIndex: number | null;
  constructor(stepIndex: number | null, message: string) {
    super(stepIndex === null ? message : `step ${stepIndex}: ${message}`);
    this.name = "SceneRunError";
    this.stepIndex = stepIndex;
  }
}

/** Selector present once the app shell has rendered; the runner waits for it before step 0. */
const APP_READY_SELECTOR = ".app-shell";
const APP_READY_TIMEOUT_MS = 30_000;
const CAPTURE_RESPONSE_TIMEOUT_MS = 60_000;

type CaptureLabel = "native-webkit" | "self-dom";

export interface CaptureTarget {
  name: string;
  /** Absolute staging path the app writes to. */
  path: string;
  fullPage: boolean;
  captureMethod: CaptureLabel;
}

/** Bridge command for one step; the capture's output path comes from `stage`. */
export function stepCommand(
  step: SceneStep,
  scene: DemoScene,
  stage: (captureName: string) => string,
): Record<string, unknown> {
  if ("scenePatch" in step) return { type: "demo-scene-patch", actions: step.scenePatch };
  if ("runScript" in step) return { type: "demo-run-script", script: step.runScript };
  if ("waitForSelector" in step)
    return {
      type: "wait-for-selector",
      selector: step.waitForSelector,
      index: 0,
      timeoutMs: step.timeoutMs,
      responseTimeoutMs: step.timeoutMs + 1000,
    };
  if ("waitForText" in step)
    return {
      type: "wait-for-text",
      text: step.waitForText,
      ...(step.selector === undefined ? {} : { selector: step.selector }),
      timeoutMs: step.timeoutMs,
      responseTimeoutMs: step.timeoutMs + 1000,
    };
  if ("capture" in step)
    return {
      type: "demo-capture",
      out: stage(step.capture),
      ...(step.selector === null ? {} : { selector: step.selector }),
      scale: scene.window.scale,
      method: step.method ?? scene.window.method ?? "native",
      responseTimeoutMs: CAPTURE_RESPONSE_TIMEOUT_MS,
    };
  // Allowlisted bridge gestures; the scene parser admits no other command.
  const gesture: Record<string, unknown> = {
    type: step.bridge,
    selector: step.selector,
    index: step.index,
  };
  if (step.bridge === "set-input-value") gesture.value = step.value;
  if (step.bridge === "scroll-selector") {
    gesture.scrollTop = step.scrollTop;
    gesture.scrollLeft = step.scrollLeft;
  }
  return gesture;
}

function failure(reply: BridgeReply): string {
  return reply.result?.error ?? `bridge answered HTTP ${reply.status}`;
}

async function expectOk(
  call: BridgeCall,
  command: Record<string, unknown>,
  stepIndex: number | null,
): Promise<BridgeReply> {
  let reply: BridgeReply;
  try {
    reply = await call(command);
  } catch (error) {
    throw new SceneRunError(stepIndex, `${String(command.type)}: ${(error as Error).message}`);
  }
  if (reply.status < 200 || reply.status >= 300 || reply.result?.ok === false)
    throw new SceneRunError(stepIndex, `${String(command.type)}: ${failure(reply)}`);
  return reply;
}

/**
 * Resize the app window to the scene's logical size. `set-window-bounds` takes physical
 * pixels, so the display's pixel ratio comes from `get-window-bounds`; the result is verified
 * because the OS may clamp a window that does not fit the screen.
 */
export async function fitWindow(call: BridgeCall, window: DemoScene["window"]): Promise<void> {
  const before = await expectOk(call, { type: "get-window-bounds" }, null);
  const ratio = Number((before.result?.layout as { devicePixelRatio?: number })?.devicePixelRatio);
  if (!Number.isFinite(ratio) || ratio <= 0)
    throw new SceneRunError(null, "get-window-bounds did not report a device pixel ratio");
  await expectOk(
    call,
    {
      type: "set-window-bounds",
      width: Math.round(window.width * ratio),
      height: Math.round(window.height * ratio),
    },
    null,
  );
  const after = await expectOk(call, { type: "get-window-bounds" }, null);
  const layout = after.result?.layout as { viewportWidth?: number } | undefined;
  const bounds = after.result?.bounds as { height?: number } | undefined;
  const height = Math.round(Number(bounds?.height) / ratio);
  if (layout?.viewportWidth !== window.width || height !== window.height)
    throw new SceneRunError(
      null,
      `the window is ${layout?.viewportWidth}x${height} CSS px instead of ${window.width}x${window.height}; ` +
        "it may not fit this display",
    );
}

export interface RunOptions {
  /** Stage path for a capture name (inside a run-owned staging folder). */
  stage: (captureName: string) => string;
  /** Waits before a capture (Node timer; an in-app timer can stall in an unpresented window). */
  sleep: (ms: number) => Promise<void>;
  /** Called before each step, for progress output. */
  onStep?: (index: number, step: SceneStep) => void;
}

/**
 * Run a validated scene against a launched demo app. Refuses unless the app reports demo mode,
 * fits the window, then runs the steps in order; the first failing step stops the run.
 */
export async function runScene(
  scene: DemoScene,
  call: BridgeCall,
  options: RunOptions,
): Promise<CaptureTarget[]> {
  const status = await expectOk(call, { type: "demo-status" }, null).catch((error: Error) => {
    throw new SceneRunError(null, `not a demo-admitted run (${error.message})`);
  });
  if (status.result?.active !== true) throw new SceneRunError(null, "the app is not in demo mode");
  await expectOk(
    call,
    {
      type: "wait-for-selector",
      selector: APP_READY_SELECTOR,
      index: 0,
      timeoutMs: APP_READY_TIMEOUT_MS,
      responseTimeoutMs: APP_READY_TIMEOUT_MS + 1000,
    },
    null,
  );
  await fitWindow(call, scene.window);
  const captures: CaptureTarget[] = [];
  for (const [index, step] of scene.steps.entries()) {
    options.onStep?.(index, step);
    const command = stepCommand(step, scene, options.stage);
    if ("capture" in step) await options.sleep(step.settleMs);
    const reply = await expectOk(call, command, index);
    if ("capture" in step) {
      const wanted = command.method === "native" ? "native-webkit" : "self-dom";
      const captureMethod = reply.result?.captureMethod;
      if (captureMethod !== wanted)
        throw new SceneRunError(
          index,
          `demo-capture: expected ${wanted}, got ${String(captureMethod)}`,
        );
      captures.push({
        name: step.capture,
        path: String(command.out),
        fullPage: step.selector === null,
        captureMethod: wanted,
      });
    }
  }
  return captures;
}

/** Pixel size from a PNG header (IHDR); null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** A full-page capture must measure the window times the scale; element captures are free. */
export function expectedFullPageSize(window: DemoScene["window"]): {
  width: number;
  height: number;
} {
  return { width: window.width * window.scale, height: window.height * window.scale };
}

interface ManifestCapture {
  name: string;
  file: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  fullPage: boolean;
  captureMethod: CaptureLabel;
}

export interface SceneManifest {
  schema: "pivan.demo-scene-manifest.v1";
  scene: { name: string; sha256: string };
  mock: {
    base: { name: string; sha256: string } | null;
    overlays: Array<{ name: string; sha256: string }>;
  };
  sourceRevision: string;
  sourceDirty: boolean;
  window: DemoScene["window"];
  captures: ManifestCapture[];
}

/** Manifest content: file names and hashes only, no absolute paths or run identities. */
export function buildManifest(input: Omit<SceneManifest, "schema">): SceneManifest {
  return { schema: "pivan.demo-scene-manifest.v1", ...input };
}
