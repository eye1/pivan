// Demo-only bridge commands (T1896, T1897). Every command refuses unless the native
// transport is running the demo adapter, which only a demo-admitted development
// run loads. The scene patch replays existing user-intent actions from an
// explicit allowlist; it is not a generic state setter.
import type { Action } from "@reduxjs/toolkit";
import { activeDemoTransport } from "../services/nativeTransport";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitRailPanelSet,
  filesSubtabChanged,
  kanbanDetailClosed,
  kanbanDetailOpened,
  sidebarHiddenSet,
  sidebarViewChanged,
  smokeScreenshotSelected,
  userCockpitHidden,
  userCockpitShown,
} from "../store/slices/uiPrefsSlice";
import { epicSelected, userTaskOpened } from "../features/workspace/state/selectionSlice";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import type { DevBridgeResult } from "../services/devBridgeEvents";
import { captureScreenshot } from "../lib/captureSelfScreenshot";

type Creator = { type: string; (payload?: never): Action };

/** User-intent actions a demo scene may replay, keyed by their action type. */
const SCENE_ACTIONS: readonly Creator[] = [
  epicSelected,
  userTaskOpened,
  userTabActivated,
  userLiveSessionChanged,
  userCockpitShown,
  userCockpitHidden,
  cockpitRailPanelSet,
  cockpitAiActivityCategoryEnabledSet,
  sidebarViewChanged,
  sidebarHiddenSet,
  filesSubtabChanged,
  kanbanDetailOpened,
  kanbanDetailClosed,
  smokeScreenshotSelected,
] as unknown as Creator[];

export const DEMO_SCENE_ACTION_TYPES: readonly string[] = SCENE_ACTIONS.map((item) => item.type);

const MAX_SCENE_STEPS = 50;

function refuse(error: string, extra: Record<string, unknown> = {}): DevBridgeResult {
  return { ok: false, error, ...extra };
}

const NOT_DEMO = "demo mode is not active: start the app with the demo launcher (demo:open)";

export async function demoStatus(): Promise<DevBridgeResult> {
  const transport = activeDemoTransport();
  if (!transport) return refuse(NOT_DEMO, { active: false });
  return { ok: true, ...(await transport).status() };
}

export async function demoRunScript(name: unknown): Promise<DevBridgeResult> {
  const transport = activeDemoTransport();
  if (!transport) return refuse(NOT_DEMO);
  if (typeof name !== "string" || !name) return refuse("demo-run-script requires a script name");
  const result = (await transport).runScript(name);
  return result.ok ? { ok: true, script: name, steps: result.steps } : refuse(result.error);
}

const MAX_CAPTURE_SCALE = 3;

interface DemoCaptureRequest {
  out?: unknown;
  selector?: unknown;
  scale?: unknown;
  method?: unknown;
}

/**
 * Capture the current viewport at an explicit scale once fonts are ready. Demo runs only:
 * ordinary `capture-self` keeps following the display's pixel ratio. The settle delay is the
 * caller's: an in-app timer can stall in an unpresented (hidden) window, so none is used here.
 */
export async function demoCapture(request: DemoCaptureRequest): Promise<DevBridgeResult> {
  if (!activeDemoTransport()) return refuse(NOT_DEMO);
  const { out, selector, scale, method } = request;
  if (typeof out !== "string" || !out) return refuse("demo-capture requires out");
  if (selector !== undefined && (typeof selector !== "string" || !selector))
    return refuse("demo-capture selector must be a non-empty string");
  if (!Number.isInteger(scale) || (scale as number) < 1 || (scale as number) > MAX_CAPTURE_SCALE)
    return refuse(`demo-capture scale must be an integer from 1 to ${MAX_CAPTURE_SCALE}`);
  if (method === "self-dom") await document.fonts?.ready;
  const result = await captureScreenshot(out, selector, {
    method,
    defaultMethod: "native",
    scale: scale as number,
  });
  return { ok: true, ...result, scale };
}

/**
 * Validate the whole patch before dispatching anything, so a refused step
 * leaves the scene unchanged.
 */
export async function demoScenePatch(
  actions: unknown,
  dispatch: (action: Action) => unknown,
): Promise<DevBridgeResult> {
  if (!activeDemoTransport()) return refuse(NOT_DEMO);
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_SCENE_STEPS)
    return refuse(`demo-scene-patch requires 1-${MAX_SCENE_STEPS} actions`);
  const planned: Action[] = [];
  for (const [index, step] of actions.entries()) {
    const type = (step as { type?: unknown } | null)?.type;
    const creator = SCENE_ACTIONS.find((item) => item.type === type);
    if (!creator)
      return refuse(`action ${index} is not an allowed scene action: ${String(type)}`, {
        allowed: DEMO_SCENE_ACTION_TYPES,
      });
    planned.push(creator((step as { payload?: never }).payload));
  }
  planned.forEach((action) => dispatch(action));
  return { ok: true, applied: planned.map((action) => action.type) };
}

/** Development-only entry from the bridge; unknown demo-* commands are refused. */
export function handleDemoCommand(
  command: { type: unknown; actions?: unknown; script?: unknown } & DemoCaptureRequest,
  dispatch: (action: Action) => unknown,
): Promise<DevBridgeResult> | DevBridgeResult {
  if (command.type === "demo-status") return demoStatus();
  if (command.type === "demo-scene-patch") return demoScenePatch(command.actions, dispatch);
  if (command.type === "demo-run-script") return demoRunScript(command.script);
  if (command.type === "demo-capture") return demoCapture(command);
  return refuse(`unknown demo command: ${String(command.type)}`);
}
