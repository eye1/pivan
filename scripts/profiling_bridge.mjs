import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const DEFAULT_RUN_MS = 15 * 60_000;
const REQUEST_MS = 25_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const UI_COUNTER_COMMANDS = new Set([
  "ui-profiler-enable",
  "ui-profiler-disable",
  "ui-profiler-reset",
  "ui-profiler-summary",
]);
const READ_COMMANDS = new Set([
  "get-memory",
  "get-dom-stats",
  "get-about-info",
  "get-state",
  "assert-text",
  "assert-selector",
  "wait-for-selector",
]);

export function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+$/.test(String(value))) throw new Error(`invalid ${name}`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    throw new Error(`invalid ${name}`);
  return number;
}

export function validateWorkload(options) {
  if (options.authorizeWorkload !== true) throw new Error("--authorize-workload is required");
  integer(options.port, "--port", 1, 65535);
  if (!options.expectedAppIdentity?.trim()) throw new Error("--expected-app-identity is required");
  if (!options.out?.trim()) throw new Error("--out must name a new private report");
  integer(options.maxDurationMs, "--max-duration-ms", 1, 2_147_483_647);
}

// Reserve before contacting a target; never replace an earlier capture or symlink.
export function reserveReport(path) {
  const absolute = resolve(path);
  mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
  const fd = openSync(absolute, "wx", 0o600);
  let finished = false;
  return (report) => {
    if (finished) return;
    finished = true;
    try {
      writeFileSync(fd, `${JSON.stringify(report, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
  };
}

export function createProfilingBridge({
  port,
  expectedAppIdentity,
  maxDurationMs = DEFAULT_RUN_MS,
}) {
  integer(port, "--port", 1, 65535);
  integer(maxDurationMs, "--max-duration-ms", 1, 2_147_483_647);
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = performance.now() + maxDurationMs;
  function remaining() {
    const ms = deadline - performance.now();
    if (ms <= 0) throw new Error("profiling run duration exceeded");
    return ms;
  }
  async function request(path, payload, allowAbsentText = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(REQUEST_MS, remaining()));
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method: payload ? "POST" : "GET",
        ...(payload
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
          : {}),
        signal: controller.signal,
        redirect: "error",
      });
      const reader = response.body?.getReader();
      if (!reader) throw new Error("missing bridge response");
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) throw new Error("bridge response exceeds 2 MiB");
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks, size);
      let body;
      try {
        body = JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new Error("invalid bridge JSON");
      }
      if (!body || typeof body !== "object") throw new Error("invalid bridge response");
      const result = body.result ?? body;
      if (!response.ok || body.ok === false || result?.ok === false) {
        if (allowAbsentText && response.status === 409 && result?.error === "text not found")
          return false;
        throw new Error(`bridge ${payload?.type ?? "health"} failed (HTTP ${response.status})`);
      }
      remaining();
      return result;
    } catch (error) {
      if (controller.signal.aborted)
        throw new Error("bridge request timed out; target work may still be running");
      // Only our bounded, static diagnostics escape; never reflect a response body.
      if (
        error instanceof Error &&
        /^(bridge |invalid bridge|missing bridge|profiling run)/.test(error.message)
      )
        throw error;
      throw new Error("bridge transport failed; target state is unknown");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
  async function verifyIdentity() {
    const result = await request("/command", { type: "get-memory", responseTimeoutMs: 20_000 });
    if ((result.memory ?? result).appIdentity !== expectedAppIdentity)
      throw new Error("profiling app identity changed or does not match");
  }
  return {
    async admit() {
      if (typeof expectedAppIdentity !== "string" || !expectedAppIdentity.trim())
        throw new Error("workload admission requires a qualified app identity");
      const health = await request("/health");
      if (health.mode !== "full" || health.resultCommands !== true)
        throw new Error("workload requires an explicitly authorized full-control fixture bridge");
      await verifyIdentity();
      return { mode: health.mode, resultCommands: true };
    },
    async command(payload) {
      if (!READ_COMMANDS.has(payload.type)) {
        if (typeof expectedAppIdentity === "string" && expectedAppIdentity.trim())
          await verifyIdentity();
        else if (!UI_COUNTER_COMMANDS.has(payload.type))
          throw new Error("workload command requires a qualified app identity");
      }
      return request("/command", payload);
    },
    async hasText(selector, text) {
      return (await request("/command", { type: "assert-text", selector, text }, true)) !== false;
    },
    async wait(ms) {
      integer(ms, "settle delay", 0, 2_147_483_647);
      if (ms >= remaining()) throw new Error("settle delay exceeds remaining run duration");
      await new Promise((resolveWait) => setTimeout(resolveWait, ms));
      remaining();
    },
    verifySample(sample) {
      if (sample.memory.appIdentity !== expectedAppIdentity)
        throw new Error("profiling sample identity changed or does not match");
      remaining();
    },
  };
}
