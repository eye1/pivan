import { describe, expect, it } from "vitest";
import type { AboutInfo, RuntimeToolDiagnostic } from "../shared/diagnostics";
import {
  buildDiagnosticSummary,
  formatProcessUptime,
  formatRuntimeTool,
  groupRuntimeTools,
} from "../features/preferences/domain/aboutSummary";

function presentRuntimeTool(row: RuntimeToolDiagnostic) {
  const found = groupRuntimeTools([row])
    .flatMap((group) => group.tools)
    .find((item) => item.tool === row);
  if (!found) throw new Error(`row ${row.id} not presented`);
  return found;
}

const ABOUT_INFO: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.5.1",
  buildMode: "development",
  commitSha: null,
  uiReloadCount: 0,
  processUptimeMs: 0,
  workspaceRoot: "/ws",
  devInstanceId: null,
  devPort: null,
  devBridgePort: null,
  os: "macos",
  arch: "aarch64",
  pid: 1,
  piRuntime: {
    activeSource: "bundled",
    overrideSource: null,
    bundledPackage: "@earendil-works/pi-coding-agent",
    bundledExpectedVersion: "0.85.1",
    bundled: { status: "available", path: null, version: "0.85.1", reason: null },
    system: { status: "missing", path: null, version: null, reason: null },
    node: { status: "available", path: null, version: "v22.23.4", reason: null },
    npmRole: "npm is not required at runtime",
  },
} as unknown as AboutInfo;

const LABELS: Record<RuntimeToolDiagnostic["id"], string> = {
  node: "External Node",
  python: "Python",
  pi: "Pi",
  gh: "gh",
  git: "Git",
  npm: "npm",
};

function tool(
  id: RuntimeToolDiagnostic["id"],
  overrides: Partial<RuntimeToolDiagnostic> = {},
): RuntimeToolDiagnostic {
  return {
    id,
    label: LABELS[id],
    source: "external",
    version: null,
    path: null,
    status: "unavailable",
    reason: null,
    ...overrides,
  };
}

const MIXED: RuntimeToolDiagnostic[] = [
  tool("npm", { source: "app PATH", status: "available", version: "10.9.9", path: "/nvm/npm" }),
  tool("gh", {
    source: "fallback",
    status: "available",
    version: "2.98.0",
    path: "/opt/homebrew/bin/gh",
    reason: "compatible fallback",
  }),
  tool("node", {
    source: "known location",
    status: "available",
    version: "v22.23.4",
    path: "/nvm/node",
  }),
  tool("git", {
    source: "managed",
    status: "available",
    version: "2.55.0",
    path: "/Library/Pivan/git",
  }),
  tool("python", {
    source: "Pivan-managed",
    status: "available",
    version: "Python 3.12.9",
    path: "/Library/Pivan/python",
  }),
  tool("pi", {
    source: "bundled",
    status: "available",
    version: "0.85.1",
    path: "/app/Resources/cli.js",
  }),
];

describe("About runtime tool presentation", () => {
  it("lists Pivan-provided tools first and keeps Node then npm adjacent", () => {
    const groups = groupRuntimeTools(MIXED);
    expect(groups.map((group) => group.title)).toEqual(["Pivan-provided", "Not Pivan-provided"]);
    expect(groups[0].tools.map((item) => item.tool.id)).toEqual(["git", "python", "pi"]);
    expect(groups[1].tools.map((item) => item.tool.id)).toEqual(["node", "npm", "gh"]);
  });

  it("uses one management term and never labels fallback or override as provided", () => {
    const byId = Object.fromEntries(MIXED.map((item) => [item.id, presentRuntimeTool(item)]));
    expect(byId.python.originLabel).toBe("Pivan-managed");
    expect(byId.git.originLabel).toBe("Pivan-managed");
    expect(byId.pi.originLabel).toBe("bundled with Pivan");
    expect(byId.gh.group).toBe("detected");
    expect(byId.gh.originLabel).toBe("fallback, not Pivan-managed");
    const override = presentRuntimeTool(tool("pi", { source: "system", status: "available" }));
    expect(override.group).toBe("detected");
    expect(override.originLabel).toBe("system override");
  });

  it("marks Node and npm as not bundled and keeps unknown provenance visibly unknown", () => {
    const node = presentRuntimeTool(MIXED[2]);
    const npm = presentRuntimeTool(MIXED[0]);
    expect(node.notBundled).toBe(true);
    expect(npm.notBundled).toBe(true);
    expect(formatRuntimeTool(node)).toContain("not bundled with Pivan");
    const failed = presentRuntimeTool(
      tool("gh", { source: "managed / compatible fallback", reason: "no compatible candidate" }),
    );
    expect(failed.group).toBe("detected");
    expect(failed.originLabel).toBe("selection unavailable, provenance unknown");
    const unknown = presentRuntimeTool(
      tool("git", { source: "unknown", reason: "collector failed" }),
    );
    expect(unknown.group).toBe("detected");
    expect(unknown.originLabel).toBe("provenance unknown");
    expect(unknown.notBundled).toBe(false);
  });

  it("keeps unavailable versions as dashes and full long paths without fabricating values", () => {
    const path = "/Users/test/long Application Support/工具/nvm/versions/node/v22/bin/node";
    const line = formatRuntimeTool(
      presentRuntimeTool(
        tool("node", {
          source: "known location",
          status: "unsupported",
          version: null,
          path,
          reason: "unsupported or malformed version",
        }),
      ),
    );
    expect(line).toContain("version —");
    expect(line).toContain(path);
    expect(line).toContain("— unsupported or malformed version");
  });

  it("copies exactly the grouped, ordered presentation shown in the dialog", () => {
    const summary = buildDiagnosticSummary(
      ABOUT_INFO,
      null,
      [],
      MIXED,
      null,
      "Workspace selection: none",
    );
    const lines = summary.split("\n");
    const start = lines.indexOf("Runtime CLI tools:") + 1;
    const groupLines = lines.slice(start, start + 2 + MIXED.length + 1);
    expect(groupLines[0]).toBe("Pivan-provided:");
    expect(groupLines[1]).toBe(
      "  Git: Pivan-managed · available · version 2.55.0 · /Library/Pivan/git",
    );
    expect(groupLines[2]).toBe(
      "  Python: Pivan-managed · available · version Python 3.12.9 · /Library/Pivan/python",
    );
    expect(groupLines[groupLines.indexOf("Not Pivan-provided:")]).toBe("Not Pivan-provided:");
    const npmIndex = groupLines.findIndex((line) => line.startsWith("  npm:"));
    expect(groupLines[npmIndex - 1]).toMatch(/^ {2}External Node:/);
    expect(groupLines[npmIndex]).toContain("not bundled with Pivan");
  });
});

describe("formatProcessUptime", () => {
  it.each([
    [0, "0s"],
    [59_999, "59s"],
    [60_000, "1m 0s"],
    [312_000, "5m 12s"],
    [3_599_999, "59m 59s"],
    [3_600_000, "1h 0m"],
    [8_040_000, "2h 14m"],
    [86_399_999, "23h 59m"],
    [86_400_000, "1d 0h"],
    [274_800_000, "3d 4h"],
    [-5, "0s"],
  ])("formats %i ms as %s", (ms, expected) => {
    expect(formatProcessUptime(ms)).toBe(expected);
  });
});
