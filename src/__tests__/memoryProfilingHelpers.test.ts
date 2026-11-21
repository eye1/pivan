// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { visibleCockpitTabs } from "../features/cockpit/domain/taskCockpitShell";
import {
  parseArgs as lifecycleArgs,
  runProfile,
} from "../../scripts/session_lifecycle_memory_profile.mjs";
import {
  cockpitTabIndex,
  parseArgs as retentionArgs,
  runRetentionSmoke,
} from "../../scripts/memory_retention_smoke.mjs";

const PRIVATE = "PRIVATE_CAPTURE_PAYLOAD";
let directory: string;
let requests: Record<string, unknown>[];
let hasSpec: boolean;
// The mocked bridge reports every optional tab text as present or absent together.
const allTabs = (present: boolean) => ({
  techSpec: present,
  friction: present,
  smoke: present,
  git: true,
});
let identity: string;
let wrongTab: boolean;
let activeTab: string;
let editorTabs: { id: string; kind: string; path: string }[];
let activeEditorId: string;
let skipDiffOpen: boolean;
let changeDiffFocus: boolean;
let live: number;
let measurement: number;
let missingSessionId: boolean;
let fetchMock: ReturnType<typeof vi.fn>;

const response = (result: unknown, status = 200) =>
  new Response(JSON.stringify({ ok: status < 400, result }), { status });
function memory() {
  return {
    appIdentity: identity,
    sampleId: `sample-${++measurement}`,
    attributionStatus: "verified",
    footprintStatus: "available",
    footprintTotalKb: 100_000,
    appFootprintKb: 20_000,
    webContent: { count: 1 },
    webKitGpu: { count: 1 },
    webKitNetworking: { count: 1 },
    webContentFootprint: { count: 1, totalKb: 80_000 },
    directPiChildren: { count: live },
    defunctDirectPiChildren: 0,
  };
}
function dom() {
  const label =
    visibleCockpitTabs(allTabs(hasSpec), true).find((tab) => tab.id === activeTab)?.label ??
    "unknown";
  return {
    totalElements: 100,
    hiddenElements: 5,
    editorSurfaces: [],
    gitDiffViewers: 0,
    agentDiffViewers: 0,
    cockpit: { activeTab: `🔍${wrongTab ? "Wrong" : label}` },
    piSessions: { total: live, visible: live, hidden: 0 },
    rawPrivate: PRIVATE,
    toolOutputViewports: [{ firstLine: PRIVATE }],
    lifecycle: {
      piRpcSessionCount: live,
      connectedPiRpcSessions: live,
      runningPiRpcSessions: 0,
      activeQuestionCount: 0,
      registeredCockpitSessionCount: live,
      displayedPiTabCount: live,
      harnessSessionActivityCount: 0,
      cockpitSessionRecordCount: live,
      diffRecordCount: 0,
      diffSessionIndexCount: 0,
      activityLogEntryCount: 0,
      activityLogEstimatedChars: 0,
      statusCounts: [{ private: PRIVATE }],
    },
  };
}
function args(out = "report.json") {
  return [
    "--port",
    "12345",
    "--expected-app-identity",
    "42:1",
    "--authorize-workload",
    "--out",
    join(directory, out),
  ];
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pivan-profile-driver-"));
  requests = [];
  hasSpec = true;
  identity = "42:1";
  wrongTab = false;
  activeTab = "session";
  editorTabs = [{ id: "existing-editor", kind: "text", path: PRIVATE }];
  activeEditorId = "existing-editor";
  skipDiffOpen = false;
  changeDiffFocus = false;
  live = 0;
  measurement = 0;
  missingSessionId = false;
  vi.stubEnv("PIVAN_DEV_BRIDGE_PORT", "");
  vi.stubEnv("PIVAN_SMOKE_BRIDGE_PORT", "");
  fetchMock = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith("/health"))
      return response({ mode: "full", resultCommands: true, private: PRIVATE });
    const command = JSON.parse(String(options.body));
    requests.push(command);
    switch (command.type) {
      case "get-memory":
        return response({ memory: memory() });
      case "get-dom-stats":
        if (changeDiffFocus && editorTabs.some((tab) => tab.id === "owned-diff"))
          activeEditorId = "existing-editor";
        return response({ dom: dom() });
      case "get-about-info":
        return response({ about: { version: "test", private: PRIVATE } });
      case "get-state":
        return response({ tabs: editorTabs, activeTabId: activeEditorId, private: PRIVATE });
      case "open-git-diff":
        if (!skipDiffOpen) {
          editorTabs.push({ id: "owned-diff", kind: "git-diff", path: PRIVATE });
          activeEditorId = "owned-diff";
        }
        return response({ ok: true, path: PRIVATE });
      case "close-active-tab": {
        const closedId = activeEditorId;
        editorTabs = editorTabs.filter((tab) => tab.id !== closedId);
        return response({ ok: true, closed: 1, tabId: closedId });
      }
      case "assert-text":
        return hasSpec
          ? response({ ok: true })
          : response({ ok: false, error: "text not found" }, 409);
      case "open-pi-session":
        live = 1;
        return response(missingSessionId ? { ok: true } : { sessionId: "owned-session" });
      case "send-pi-input":
        return response({ ok: true });
      case "close-pi-session":
        live = 0;
        return response({ ok: true });
      case "click-selector":
        activeTab = visibleCockpitTabs(allTabs(hasSpec), true)[command.index]?.id ?? "unknown";
        return response({ ok: true });
      default:
        return response({ ok: true });
    }
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("profiling driver templates", () => {
  it("requires workload/identity/output admission and strict finite numeric options", () => {
    for (const parse of [lifecycleArgs, retentionArgs]) {
      expect(() => parse([])).toThrow("authorize-workload");
      expect(() => parse(["--authorize-workload"])).toThrow();
      expect(() => parse([...args(), "--port", "123garbage"])).toThrow();
      expect(() => parse([...args(), "--settle-ms", "2147483648"])).toThrow();
    }
    expect(() => lifecycleArgs([...args(), "--cycles", "101"])).toThrow();
    expect(() =>
      lifecycleArgs([...args(), "--post-close-ms", Array(11).fill("0").join(",")]),
    ).toThrow("at most 10");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "uses the real Cockpit layout with TechSpec=%s and verifies sampled panels",
    async (techSpec) => {
      hasSpec = techSpec;
      visibleCockpitTabs(allTabs(techSpec), true).forEach((tab, index) =>
        expect(cockpitTabIndex(tab.id, allTabs(techSpec))).toBe(index),
      );
      const result = await runRetentionSmoke(retentionArgs([...args(), "--settle-ms", "0"]));
      expect(result.ok).toBe(true);
      expect(result.schemaVersion).toBe("pivan.memory-retention.v3");
      expect(result.samples.map((point: { label: string }) => point.label)).toContain("cockpit-ai");
      const saved = readFileSync(join(directory, "report.json"), "utf8");
      expect(saved).not.toContain(PRIVATE);
      expect(requests.some((request) => request.type === "get-state")).toBe(false);
    },
  );

  it("fails on wrong panel readback rather than saving a falsely named sample", async () => {
    wrongTab = true;
    await expect(runRetentionSmoke(retentionArgs([...args(), "--settle-ms", "0"]))).rejects.toThrow(
      "readback",
    );
    const report = JSON.parse(readFileSync(join(directory, "report.json"), "utf8"));
    expect(report.ok).toBe(false);
    expect(report.samples).toHaveLength(1);
  });

  it("projects optional diff observations and closes only the newly active diff, never all tabs", async () => {
    const result = await runRetentionSmoke(
      retentionArgs([...args(), "--settle-ms", "0", "--diff-path", PRIVATE]),
    );
    expect(JSON.stringify(result)).not.toContain(PRIVATE);
    expect(result.diffRequested).toBe(true);
    expect(requests.some((request) => request.type === "close-active-tab")).toBe(true);
    expect(requests.some((request) => request.type === "close-all-diff-tabs")).toBe(false);
    expect(editorTabs.map((tab) => tab.id)).toEqual(["existing-editor"]);
  });

  it.each(["no-created-diff", "changed-focus"])(
    "refuses ambiguous diff cleanup: %s",
    async (scenario) => {
      skipDiffOpen = scenario === "no-created-diff";
      changeDiffFocus = scenario === "changed-focus";
      await expect(
        runRetentionSmoke(retentionArgs([...args(), "--settle-ms", "0", "--diff-path", PRIVATE])),
      ).rejects.toThrow("diff");
      expect(requests.some((request) => request.type === "close-active-tab")).toBe(false);
      expect(editorTabs.some((tab) => tab.id === "existing-editor")).toBe(true);
    },
  );

  it("binds prompt/close to the session returned by this run and never saves raw payloads", async () => {
    const options = lifecycleArgs([
      ...args(),
      "--cycles",
      "1",
      "--settle-ms",
      "0",
      "--open-settle-ms",
      "0",
      "--prompt-settle-ms",
      "0",
      "--close-settle-ms",
      "0",
      "--post-close-ms",
      "2,1",
      "--prompt",
      PRIVATE,
    ]);
    const result = await runProfile(options);
    for (const request of requests.filter((request) =>
      ["send-pi-input", "close-pi-session"].includes(String(request.type)),
    ))
      expect(request.sessionId).toBe("owned-session");
    expect(result.schemaVersion).toBe("pivan.session-lifecycle-memory.v3");
    expect(JSON.stringify(result)).not.toContain(PRIVATE);
    expect(JSON.stringify(result)).not.toContain("owned-session");
    const settled = result.samples
      .filter((point) => point.phase === "settled")
      .map((point) => {
        if (typeof point.settleMs !== "number")
          throw new Error("settled elapsed time is unavailable");
        return point.settleMs;
      });
    expect(settled).toHaveLength(2);
    expect(settled[1]).toBeGreaterThanOrEqual(settled[0]);
    expect(requests.some((request) => request.type === "get-state")).toBe(false);
  });

  it("refuses a nonempty baseline before any UI mutation", async () => {
    live = 1;
    const options = lifecycleArgs([...args(), "--settle-ms", "0"]);
    await expect(runProfile(options)).rejects.toThrow("empty fixture baseline");
    expect(
      requests.every((request) =>
        ["get-memory", "get-dom-stats", "get-about-info"].includes(String(request.type)),
      ),
    ).toBe(true);
  });

  it("does not send/close anything when an open acknowledgement has no owned session ID", async () => {
    missingSessionId = true;
    const options = lifecycleArgs([...args(), "--settle-ms", "0"]);
    await expect(runProfile(options)).rejects.toThrow("owned session identity");
    expect(
      requests.some((request) =>
        ["send-pi-input", "close-pi-session"].includes(String(request.type)),
      ),
    ).toBe(false);
  });

  it("refuses an existing output before contacting any target", async () => {
    writeFileSync(join(directory, "report.json"), "earlier evidence");
    await expect(runRetentionSmoke(retentionArgs(args()))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(join(directory, "report.json"), "utf8")).toBe("earlier evidence");
  });

  it("keeps the responsiveness counter CLI compatible with the bounded unwrapped result", () => {
    const moduleURL = pathToFileURL(resolve("scripts/ui-blocking-profiler.mjs")).href;
    const code = `globalThis.fetch = async () => new Response(JSON.stringify({ok:true,result:{profiler:{enabled:false,totalEventCount:0}}})); process.argv=[process.execPath,"ui-blocking-profiler.mjs","summary"]; await import(${JSON.stringify(moduleURL)});`;
    expect(
      execFileSync(process.execPath, ["--input-type=module", "-e", code], {
        encoding: "utf8",
        timeout: 5000,
        env: { ...process.env, PIVAN_CAPTURE_BRIDGE_PORT: "12345" },
      }),
    ).toContain("totalEventCount");
  });

  it("imports workload templates and prints help without a network effect", () => {
    const scripts = ["memory_retention_smoke.mjs", "session_lifecycle_memory_profile.mjs"];
    const imports = scripts
      .map(
        (name) => `await import(${JSON.stringify(pathToFileURL(resolve("scripts", name)).href)});`,
      )
      .join("\n");
    const code = `globalThis.fetch = () => { throw new Error("UNEXPECTED_NETWORK"); }; ${imports} console.log("safe imports");`;
    expect(
      execFileSync(process.execPath, ["--input-type=module", "-e", code], {
        encoding: "utf8",
        timeout: 5000,
      }),
    ).toContain("safe imports");
    for (const name of [...scripts, "ui-blocking-profiler.mjs"]) {
      const helpCode = `globalThis.fetch = () => { throw new Error("UNEXPECTED_NETWORK"); }; process.argv = [process.execPath, ${JSON.stringify(resolve("scripts", name))}, "--help"]; await import(${JSON.stringify(pathToFileURL(resolve("scripts", name)).href)});`;
      expect(() =>
        execFileSync(process.execPath, ["--input-type=module", "-e", helpCode], {
          stdio: "pipe",
          timeout: 5000,
        }),
      ).not.toThrow();
    }
  });
});
