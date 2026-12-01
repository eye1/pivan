// Demo scene format (T1897). Pure and dependency-light so the Node scene runner
// and the Vitest suite validate committed scenes the same way, before any app launches.
//
// A scene describes one shot (or a short series of shots): the mock to open, the
// window to fit and an ordered list of allowlisted steps ending in named captures.
import { DemoMockError, validateDemoOverlay } from "./mockFormat.ts";
import type { ScreenshotMethod } from "../services/devBridgeEvents.ts";

/** @public Used by scripts/demo_scene.mjs (Node) before launch. */
export const SCENE_SCHEMA_VERSION = 1;

/** Bridge gestures a scene may replay. `raw`, `dispatch` and the rest are not scene steps. */
const SCENE_BRIDGE_COMMANDS = ["click-selector", "scroll-selector", "set-input-value"] as const;
type SceneBridgeCommand = (typeof SCENE_BRIDGE_COMMANDS)[number];

/** An overlay file path (relative to the working directory) or an inline overlay object. */
type SceneOverlay = string | Record<string, unknown>;

export interface SceneWindow {
  /** Logical (CSS) pixels. */
  width: number;
  height: number;
  /** Capture scale: output pixels per CSS pixel. */
  scale: number;
  method?: ScreenshotMethod;
}

interface SceneAction {
  type: string;
  payload?: unknown;
}

export type SceneStep =
  | { scenePatch: SceneAction[] }
  | { runScript: string }
  | {
      bridge: SceneBridgeCommand;
      selector: string;
      index: number;
      value?: string;
      scrollTop?: number;
      scrollLeft?: number;
    }
  | { waitForSelector: string; timeoutMs: number }
  | { waitForText: string; selector?: string; timeoutMs: number }
  | { capture: string; selector: string | null; settleMs: number; method?: ScreenshotMethod };

export interface DemoScene {
  schemaVersion: typeof SCENE_SCHEMA_VERSION;
  description?: string;
  mock: { base: "default" | null; overlays: SceneOverlay[] };
  window: SceneWindow;
  steps: SceneStep[];
}

/** @public Used by scripts/demo_scene.mjs (Node) before launch. */
export class DemoSceneError extends Error {
  readonly source: string;
  readonly path: string;
  constructor(source: string, path: string, message: string) {
    super(`${source}: ${path}: ${message}`);
    this.name = "DemoSceneError";
    this.source = source;
    this.path = path;
  }
}

export const DEFAULT_WINDOW: SceneWindow = { width: 1440, height: 920, scale: 2 };
const DEFAULT_WAIT_MS = 10_000;
const DEFAULT_SETTLE_MS = 400;
const MAX_WAIT_MS = 120_000;
const MAX_SETTLE_MS = 10_000;
const MAX_STEPS = 200;
const MAX_PATCH_ACTIONS = 50;
const MAX_OVERLAYS = 8;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTION_TYPE = /^[A-Za-z]+\/[A-Za-z]+$/;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class SceneChecker {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
  fail(path: string, message: string): never {
    throw new DemoSceneError(this.source, path, message);
  }
  object(value: unknown, path: string, allowed: string[]): Json {
    if (!isObject(value)) this.fail(path, "must be an object");
    for (const key of Object.keys(value))
      if (!allowed.includes(key)) this.fail(`${path}.${key}`, "unknown field");
    return value;
  }
  text(value: unknown, path: string, max = 500): string {
    if (typeof value !== "string" || value.length === 0 || value.length > max)
      this.fail(path, `must be a non-empty string of at most ${max} characters`);
    return value;
  }
  integer(value: unknown, path: string, min: number, max: number, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
      this.fail(path, `must be an integer from ${min} to ${max}`);
    return value;
  }
  name(value: unknown, path: string): string {
    if (typeof value !== "string" || value.length > 48 || !NAME.test(value))
      this.fail(path, "must be lowercase words joined by single hyphens (at most 48 characters)");
    return value;
  }
}

function parseMethod(
  check: SceneChecker,
  value: unknown,
  path: string,
): ScreenshotMethod | undefined {
  if (value === undefined || value === "native" || value === "self-dom") return value;
  check.fail(path, 'must be "native" or "self-dom"');
}

function parseWindow(check: SceneChecker, value: unknown): SceneWindow {
  if (value === undefined) return { ...DEFAULT_WINDOW };
  const entry = check.object(value, "$.window", ["width", "height", "scale", "method"]);
  const method = parseMethod(check, entry.method, "$.window.method");
  return {
    width: check.integer(entry.width, "$.window.width", 1080, 3840, DEFAULT_WINDOW.width),
    height: check.integer(entry.height, "$.window.height", 720, 2400, DEFAULT_WINDOW.height),
    scale: check.integer(entry.scale, "$.window.scale", 1, 3, DEFAULT_WINDOW.scale),
    ...(method === undefined ? {} : { method }),
  };
}

/** An inline overlay is checked with the mock format's own validator; its error names the scene field. */
function checkInlineOverlay(check: SceneChecker, overlay: Json, path: string) {
  try {
    validateDemoOverlay(overlay, check.source);
  } catch (error) {
    if (error instanceof DemoMockError)
      check.fail(`${path}${error.path.slice(1)}`, error.message.split(": ").slice(2).join(": "));
    throw error;
  }
}

function parseMock(check: SceneChecker, value: unknown): DemoScene["mock"] {
  if (value === undefined) return { base: "default", overlays: [] };
  const entry = check.object(value, "$.mock", ["base", "overlays"]);
  const base = entry.base === undefined ? "default" : entry.base;
  if (base !== "default" && base !== null)
    check.fail("$.mock.base", 'must be "default" (the committed base mock) or null (empty base)');
  const overlays = entry.overlays === undefined ? [] : entry.overlays;
  if (!Array.isArray(overlays) || overlays.length > MAX_OVERLAYS)
    check.fail("$.mock.overlays", `must be an array of at most ${MAX_OVERLAYS} overlays`);
  overlays.forEach((overlay, index) => {
    const path = `$.mock.overlays[${index}]`;
    if (typeof overlay === "string") check.text(overlay, path, 1024);
    else if (isObject(overlay)) checkInlineOverlay(check, overlay, path);
    else check.fail(path, "must be an overlay file path or an inline overlay object");
  });
  return { base, overlays: overlays as SceneOverlay[] };
}

function parseBridgeStep(check: SceneChecker, entry: Json, path: string): SceneStep {
  const command = entry.bridge;
  if (!SCENE_BRIDGE_COMMANDS.includes(command as SceneBridgeCommand))
    check.fail(
      `${path}.bridge`,
      `must be one of ${SCENE_BRIDGE_COMMANDS.join(", ")}; other commands are not scene steps`,
    );
  const allowed = ["bridge", "selector", "index"];
  if (command === "set-input-value") allowed.push("value");
  if (command === "scroll-selector") allowed.push("scrollTop", "scrollLeft");
  check.object(entry, path, allowed);
  const step: SceneStep = {
    bridge: command as SceneBridgeCommand,
    selector: check.text(entry.selector, `${path}.selector`),
    index: check.integer(entry.index, `${path}.index`, 0, 1000, 0),
  };
  if (command === "set-input-value") {
    if (typeof entry.value !== "string" || entry.value.length > 2000)
      check.fail(`${path}.value`, "must be a string of at most 2000 characters");
    step.value = entry.value;
  }
  if (command === "scroll-selector") {
    step.scrollTop = check.integer(entry.scrollTop, `${path}.scrollTop`, 0, 1_000_000, 0);
    step.scrollLeft = check.integer(entry.scrollLeft, `${path}.scrollLeft`, 0, 1_000_000, 0);
  }
  return step;
}

function parseStep(check: SceneChecker, value: unknown, index: number): SceneStep {
  const path = `$.steps[${index}]`;
  if (!isObject(value)) check.fail(path, "must be an object");
  const kinds = ["scenePatch", "runScript", "bridge", "waitForSelector", "waitForText", "capture"];
  const present = kinds.filter((kind) => kind in value);
  if (present.length !== 1) check.fail(path, `needs exactly one of ${kinds.join(", ")}`);
  switch (present[0]) {
    case "scenePatch": {
      check.object(value, path, ["scenePatch"]);
      const actions = value.scenePatch;
      if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_PATCH_ACTIONS)
        check.fail(`${path}.scenePatch`, `must be an array of 1-${MAX_PATCH_ACTIONS} actions`);
      return {
        scenePatch: actions.map((action, at) => {
          const actionPath = `${path}.scenePatch[${at}]`;
          const entry = check.object(action, actionPath, ["type", "payload"]);
          if (typeof entry.type !== "string" || !ACTION_TYPE.test(entry.type))
            check.fail(
              `${actionPath}.type`,
              'must be an action type such as "uiPrefs/cockpitShown"',
            );
          return entry as unknown as SceneAction;
        }),
      };
    }
    case "runScript":
      check.object(value, path, ["runScript"]);
      return { runScript: check.text(value.runScript, `${path}.runScript`, 128) };
    case "bridge":
      return parseBridgeStep(check, value, path);
    case "waitForSelector":
      check.object(value, path, ["waitForSelector", "timeoutMs"]);
      return {
        waitForSelector: check.text(value.waitForSelector, `${path}.waitForSelector`),
        timeoutMs: check.integer(
          value.timeoutMs,
          `${path}.timeoutMs`,
          100,
          MAX_WAIT_MS,
          DEFAULT_WAIT_MS,
        ),
      };
    case "waitForText": {
      check.object(value, path, ["waitForText", "selector", "timeoutMs"]);
      const step: SceneStep = {
        waitForText: check.text(value.waitForText, `${path}.waitForText`),
        timeoutMs: check.integer(
          value.timeoutMs,
          `${path}.timeoutMs`,
          100,
          MAX_WAIT_MS,
          DEFAULT_WAIT_MS,
        ),
      };
      if (value.selector !== undefined)
        step.selector = check.text(value.selector, `${path}.selector`);
      return step;
    }
    default: {
      check.object(value, path, ["capture", "selector", "settleMs", "method"]);
      const selector =
        value.selector === undefined || value.selector === null ? null : value.selector;
      const method = parseMethod(check, value.method, `${path}.method`);
      return {
        // Keep the step kind first for CLI progress output.
        capture: check.name(value.capture, `${path}.capture`),
        selector: selector === null ? null : check.text(selector, `${path}.selector`),
        settleMs: check.integer(
          value.settleMs,
          `${path}.settleMs`,
          0,
          MAX_SETTLE_MS,
          DEFAULT_SETTLE_MS,
        ),
        ...(method === undefined ? {} : { method }),
      };
    }
  }
}

/**
 * Validate a scene and fill its defaults. Throws DemoSceneError naming the source
 * and JSON path. Action names are checked against the app's allowlist at run time
 * (and for committed scenes by their test); here only their shape is checked.
 * @public Used by scripts/demo_scene.mjs (Node) before launch.
 */
export function parseDemoScene(value: unknown, source: string): DemoScene {
  const check = new SceneChecker(source);
  const scene = check.object(value, "$", [
    "schemaVersion",
    "description",
    "mock",
    "window",
    "steps",
  ]);
  if (scene.schemaVersion !== SCENE_SCHEMA_VERSION)
    check.fail("$.schemaVersion", `must be ${SCENE_SCHEMA_VERSION}`);
  if (scene.description !== undefined) check.text(scene.description, "$.description", 400);
  const steps: unknown = scene.steps;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS)
    check.fail("$.steps", `must be an array of 1-${MAX_STEPS} steps`);
  const parsed = (steps as unknown[]).map((step, index) => parseStep(check, step, index));
  const seen = new Set<string>();
  parsed.forEach((step, index) => {
    if (!("capture" in step)) return;
    if (seen.has(step.capture))
      check.fail(`$.steps[${index}].capture`, `capture name "${step.capture}" is used twice`);
    seen.add(step.capture);
  });
  if (seen.size === 0) check.fail("$.steps", "needs at least one capture step");
  return {
    schemaVersion: SCENE_SCHEMA_VERSION,
    ...(scene.description === undefined ? {} : { description: scene.description as string }),
    mock: parseMock(check, scene.mock),
    window: parseWindow(check, scene.window),
    steps: parsed,
  };
}

/** The scene name is its file name without `.json`; it prefixes every output file. */
export function sceneNameFromFile(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file;
  const name = base.replace(/\.json$/, "");
  if (!NAME.test(name) || name.length > 48)
    throw new DemoSceneError(
      file,
      "(file name)",
      "scene file names must be lowercase words joined by hyphens, ending in .json",
    );
  return name;
}

/** Output files of one scene run, in capture order: `<scene>-<capture>.png` plus the manifest. */
export function sceneOutputFiles(sceneName: string, scene: DemoScene): string[] {
  const captures = scene.steps.flatMap((step) =>
    "capture" in step ? [`${sceneName}-${step.capture}.png`] : [],
  );
  return [...captures, `${sceneName}-manifest.json`];
}
