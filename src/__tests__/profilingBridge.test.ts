// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createProfilingBridge,
  integer,
  reserveReport,
  validateWorkload,
} from "../../scripts/profiling_bridge.mjs";

const reply = (result: unknown, status = 200) =>
  new Response(JSON.stringify({ ok: status < 400, result }), { status });
let directory: string;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pivan-profile-"));
  fetchMock = vi.fn(() => Promise.reject(new Error("unexpected network")));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("profiling bridge boundaries", () => {
  it("rejects partial numbers, implicit targets and missing workload grants", () => {
    for (const value of ["123garbage", "1.5", "-1", "", undefined])
      expect(() => integer(value, "port", 1, 65535)).toThrow();
    expect(() => createProfilingBridge({ port: 65536 })).toThrow();
    const options = {
      port: 12345,
      expectedAppIdentity: "42:1",
      out: join(directory, "new.json"),
      authorizeWorkload: true,
      maxDurationMs: 1000,
    };
    expect(() => validateWorkload(options)).not.toThrow();
    for (const patch of [
      { authorizeWorkload: false },
      { authorizeWorkload: "false" },
      { port: null },
      { expectedAppIdentity: "" },
      { out: "" },
    ])
      expect(() => validateWorkload({ ...options, ...patch })).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses capture-only before commands and refuses a foreign app before mutations", async () => {
    fetchMock.mockResolvedValueOnce(reply({ mode: "capture-only", resultCommands: false }));
    await expect(
      createProfilingBridge({ port: 12345, expectedAppIdentity: "42:1" }).admit(),
    ).rejects.toThrow("full-control");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(reply({ mode: "full", resultCommands: true }))
      .mockResolvedValueOnce(reply({ memory: { appIdentity: "other" } }));
    await expect(
      createProfilingBridge({ port: 12345, expectedAppIdentity: "42:1" }).admit(),
    ).rejects.toThrow("identity");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).type).toBe("get-memory");
  });

  it("does not admit an unbound workload through the lower-level client", async () => {
    const bridge = createProfilingBridge({ port: 12345 });
    await expect(bridge.admit()).rejects.toThrow("qualified app identity");
    await expect(bridge.command({ type: "open-pi-session" })).rejects.toThrow(
      "qualified app identity",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rechecks identity before each mutation and rejects redirects at transport", async () => {
    fetchMock.mockResolvedValueOnce(reply({ memory: { appIdentity: "other" } }));
    const bridge = createProfilingBridge({ port: 12345, expectedAppIdentity: "42:1" });
    await expect(bridge.command({ type: "open-pi-session" })).rejects.toThrow("identity");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error" });
  });

  it("recognizes only the exact absent-text response; never reflects private errors", async () => {
    const bridge = createProfilingBridge({ port: 12345 });
    fetchMock.mockResolvedValueOnce(reply({ ok: false, error: "text not found" }, 409));
    await expect(bridge.hasText(".tabs", "Tech Spec")).resolves.toBe(false);
    fetchMock.mockResolvedValueOnce(reply({ ok: false, error: "PRIVATE_RESPONSE" }, 409));
    await expect(bridge.hasText(".tabs", "Tech Spec")).rejects.toThrow("HTTP 409");
    fetchMock.mockResolvedValueOnce(new Response("PRIVATE_RESPONSE", { status: 500 }));
    await expect(bridge.command({ type: "ui-profiler-summary" })).rejects.toThrow(
      "invalid bridge JSON",
    );
  });

  it("bounds the complete response instead of parsing a prefix", async () => {
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(2 * 1024 * 1024 + 1)));
    await expect(
      createProfilingBridge({ port: 12345 }).command({ type: "ui-profiler-summary" }),
    ).rejects.toThrow("2 MiB");
  });

  it("times out a transport wait without certifying target cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    fetchMock.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const timedOut = expect(
      createProfilingBridge({ port: 12345, maxDurationMs: 20 }).command({
        type: "ui-profiler-summary",
      }),
    ).rejects.toThrow("target work may still be running");
    await vi.advanceTimersByTimeAsync(21);
    await timedOut;
  });

  it("refuses a wait outside the remaining run budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    await expect(
      createProfilingBridge({ port: 12345, maxDurationMs: 10 }).wait(20),
    ).rejects.toThrow("remaining run duration");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reserves private new reports and refuses earlier files/symlinks", () => {
    const path = join(directory, "report.json");
    const finish = reserveReport(path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(() => reserveReport(path)).toThrow();
    finish({ ok: false, cleanup: "not attempted" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ok: false, cleanup: "not attempted" });
    const target = join(directory, "original.json");
    writeFileSync(target, "unchanged");
    const alias = join(directory, "alias.json");
    symlinkSync(target, alias);
    expect(() => reserveReport(alias)).toThrow();
    expect(readFileSync(target, "utf8")).toBe("unchanged");
  });
});
