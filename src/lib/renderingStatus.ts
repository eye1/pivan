import type { AboutInfo } from "../shared/diagnostics";

export const DEFAULT_RENDERING_SAMPLE_MS = 250;
export const MAX_RENDERING_SAMPLE_MS = 1_000;
export const RENDERING_IDENTITY_BUDGET_MS = 5_000;
export const RENDERING_RESPONSE_HEADROOM_MS = 500;

const identityKeys = [
  "pid",
  "workspaceRoot",
  "buildMode",
  "devInstanceId",
  "devPort",
  "devBridgePort",
  "commitSha",
] as const;
export type RenderingIdentity = Pick<AboutInfo, (typeof identityKeys)[number]>;
export type RenderingRequest = {
  sampleMs?: number;
  expectedIdentity: RenderingIdentity;
  responseTimeoutMs?: number;
  timeoutMs?: number;
};
type DocumentState = { visibility: DocumentVisibilityState; focused: boolean };
export type RenderingEnvironment = {
  getIdentity: () => Promise<RenderingIdentity>;
  now: () => number;
  documentState: () => DocumentState;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame: (id: number) => void;
  setTimer: (callback: () => void, ms: number) => number;
  clearTimer: (id: number) => void;
};
type Status =
  | "progress"
  | "stalled"
  | "invalid-input"
  | "identity-mismatch"
  | "identity-unavailable"
  | "unsupported"
  | "timeout"
  | "cancelled"
  | "unavailable";
export type RenderingStatus = {
  ok: boolean;
  status: Status;
  reason: string;
  sampleMs: number;
  callbackCount: number;
  elapsedMs: number | null;
  before: DocumentState | null;
  after: DocumentState | null;
  expectedIdentity: unknown;
  observedIdentity: unknown;
  finalIdentity: unknown;
};

function validIdentity(value: unknown): value is RenderingIdentity {
  if (!value || typeof value !== "object") return false;
  const item = value as RenderingIdentity;
  const port = (value: unknown) =>
    typeof value === "string" && /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 65535;
  return (
    Number.isSafeInteger(item.pid) &&
    item.pid > 0 &&
    typeof item.workspaceRoot === "string" &&
    item.workspaceRoot.startsWith("/") &&
    typeof item.buildMode === "string" &&
    item.buildMode.length > 0 &&
    typeof item.devInstanceId === "string" &&
    item.devInstanceId.length > 0 &&
    port(item.devPort) &&
    port(item.devBridgePort) &&
    (item.commitSha === null || (typeof item.commitSha === "string" && item.commitSha.length > 0))
  );
}
function identityOnly(value: RenderingIdentity): RenderingIdentity {
  return Object.fromEntries(identityKeys.map((key) => [key, value[key]])) as RenderingIdentity;
}

/** Short-lived observation with injected effects; no DOM events, layout reads or application state. */
export function observeRenderingStatus(
  request: RenderingRequest,
  env: RenderingEnvironment,
  signal: AbortSignal,
): Promise<RenderingStatus> {
  const sampleMs = request.sampleMs === undefined ? DEFAULT_RENDERING_SAMPLE_MS : request.sampleMs;
  const result: RenderingStatus = {
    ok: false,
    status: "invalid-input",
    reason: "",
    sampleMs,
    callbackCount: 0,
    elapsedMs: null,
    before: null,
    after: null,
    expectedIdentity: request.expectedIdentity ?? null,
    observedIdentity: null,
    finalIdentity: null,
  };
  const invalid = (reason: string) => Promise.resolve({ ...result, reason });
  if (!Number.isSafeInteger(sampleMs) || sampleMs < 1 || sampleMs > MAX_RENDERING_SAMPLE_MS)
    return invalid(`sampleMs must be an integer from 1 to ${MAX_RENDERING_SAMPLE_MS}`);
  if (!validIdentity(request.expectedIdentity))
    return invalid(
      "expectedIdentity requires pid, absolute workspaceRoot, buildMode, devInstanceId, ports and commitSha (string/null)",
    );
  const expected = identityOnly(request.expectedIdentity);
  result.expectedIdentity = expected;
  const deadlineMs = sampleMs + RENDERING_IDENTITY_BUDGET_MS;
  const responseMs = request.responseTimeoutMs ?? request.timeoutMs ?? 10_000;
  if (
    !Number.isSafeInteger(responseMs) ||
    responseMs < deadlineMs + RENDERING_RESPONSE_HEADROOM_MS ||
    responseMs > 60_000
  )
    return invalid(
      `responseTimeoutMs must be ${deadlineMs + RENDERING_RESPONSE_HEADROOM_MS}..60000`,
    );

  return new Promise((resolve) => {
    let settled = false;
    const deadline = signal.aborted
      ? undefined
      : env.setTimer(
          () => finish("timeout", "Observation deadline elapsed; identity/sample incomplete"),
          deadlineMs,
        );
    let sampleTimer: number | undefined;
    let frame: number | undefined;
    let started: number | undefined;
    const stopFrames = () => {
      if (frame !== undefined) env.cancelFrame(frame);
      frame = undefined;
      if (sampleTimer !== undefined) env.clearTimer(sampleTimer);
      sampleTimer = undefined;
    };
    const finish = (status: Status, reason: string) => {
      if (settled) return;
      settled = true;
      stopFrames();
      if (deadline !== undefined) env.clearTimer(deadline);
      signal.removeEventListener("abort", abort);
      resolve({ ...result, ok: status === "progress" || status === "stalled", status, reason });
    };
    const abort = () => finish("cancelled", "Observation cancelled; no live-smoke conclusion");
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    const verify = async (phase: "observedIdentity" | "finalIdentity") => {
      let identity: RenderingIdentity;
      try {
        identity = await env.getIdentity();
      } catch {
        finish("identity-unavailable", "Native About identity unavailable");
        return false;
      }
      if (settled) return false;
      result[phase] = identity && typeof identity === "object" ? identityOnly(identity) : null;
      if (identity?.buildMode && identity.buildMode !== "development") {
        finish("unsupported", "Rendering observation is development-only");
        return false;
      }
      if (!validIdentity(identity)) {
        finish(
          "identity-unavailable",
          "Native About identity incomplete; unavailable fields retained",
        );
        return false;
      }
      if (identityKeys.some((key) => identity[key] !== expected[key])) {
        finish(
          "identity-mismatch",
          "Native identity differs from expected identity; sample not a matching smoke",
        );
        return false;
      }
      return true;
    };
    const sample = async () => {
      if (!(await verify("observedIdentity"))) return;
      if (!env.requestFrame) {
        finish("unsupported", "requestAnimationFrame unavailable");
        return;
      }
      result.before = env.documentState();
      started = env.now();
      if (!Number.isFinite(started)) {
        finish("unavailable", "Observation clock unavailable");
        return;
      }
      let sampling = true;
      const tick: FrameRequestCallback = () => {
        if (settled || !sampling) return;
        frame = undefined;
        result.callbackCount += 1;
        try {
          frame = env.requestFrame!(tick);
        } catch {
          finish("unavailable", "Animation callback scheduling failed");
        }
      };
      const endSample = async () => {
        sampling = false;
        stopFrames();
        const elapsedMs = env.now() - started!;
        if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
          finish("unavailable", "Observation clock unavailable");
          return;
        }
        result.elapsedMs = elapsedMs;
        result.after = env.documentState();
        await verify("finalIdentity")
          .then((matches) => {
            if (matches)
              finish(
                result.callbackCount > 0 ? "progress" : "stalled",
                result.callbackCount > 0
                  ? "Callbacks observed in this sample only; not live scenario or native presentation proof"
                  : "No animation callbacks observed in this interval; not a screenshot or scenario pass",
              );
          })
          .catch(() => finish("unavailable", "Observation failed"));
      };
      sampleTimer = env.setTimer(() => {
        void endSample().catch(() => finish("unavailable", "Observation failed"));
      }, sampleMs);
      frame = env.requestFrame(tick);
    };
    void sample().catch(() => finish("unavailable", "Observation failed"));
  });
}
