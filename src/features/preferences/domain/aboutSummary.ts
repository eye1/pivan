import type { AboutInfo, RuntimeToolDiagnostic } from "../../../shared/diagnostics";

type DiagnosticWarning = {
  title: string;
  status: string;
  explanation: string;
  outputSummary: string | null;
  remediationCommand: string | null;
  docsUrl: string | null;
  command: string | null;
};

export function valueOrDash(value: string | null | undefined) {
  return value && value.trim() ? value : "—";
}

/** Compact elapsed time: `42s`, `5m 12s`, `2h 14m`, `3d 4h`. Negative input clamps to zero. */
export function formatProcessUptime(elapsedMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, elapsedMs) / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function warningDetails(warning: DiagnosticWarning) {
  return [
    warning.outputSummary ? `Details: ${warning.outputSummary}` : null,
    warning.remediationCommand ? `Remediation: ${warning.remediationCommand}` : null,
    warning.docsUrl ? `Docs: ${warning.docsUrl}` : null,
    warning.command ? `Command: ${warning.command}` : null,
  ].filter((detail): detail is string => Boolean(detail));
}

export function buildDiagnosticSummary(
  info: AboutInfo,
  repoPath: string | null,
  startupWarnings: DiagnosticWarning[],
  tools: RuntimeToolDiagnostic[] | null,
  toolError: string | null,
  workspaceSelectionSummary: string,
) {
  const startupWarningLines = startupWarnings.length
    ? startupWarnings.flatMap((warning) => [
        `Startup warning: ${warning.title} [${warning.status}]`,
        `  ${warning.explanation}`,
        ...warningDetails(warning).map((detail) => `  ${detail}`),
      ])
    : ["Startup warnings: none captured"];

  return [
    `${info.appName} ${info.version}`,
    `Build mode: ${info.buildMode}`,
    `Commit: ${valueOrDash(info.commitSha)}`,
    `Workspace: ${valueOrDash(info.workspaceRoot)}`,
    `Repo: ${valueOrDash(repoPath)}`,
    `Dev instance: ${valueOrDash(info.devInstanceId)}`,
    `Dev port: ${valueOrDash(info.devPort)}`,
    `Bridge port: ${valueOrDash(info.devBridgePort)}`,
    `Runtime: ${info.os}/${info.arch} pid ${info.pid}`,
    `Pi runtime: ${info.piRuntime.activeSource}`,
    `Bundled Pi: ${valueOrDash(info.piRuntime.bundled.version)} at ${valueOrDash(info.piRuntime.bundled.path)}`,
    "Runtime CLI tools:",
    ...(tools
      ? runtimeToolCopyLines(tools)
      : [toolError ? `Unavailable: ${toolError}` : "Loading…"]),
    ...startupWarningLines,
    workspaceSelectionSummary,
  ].join("\n");
}

type RuntimeToolGroupId = "provided" | "detected";

export type RuntimeToolPresentation = {
  tool: RuntimeToolDiagnostic;
  group: RuntimeToolGroupId;
  originLabel: string;
  notBundled: boolean;
};

export type RuntimeToolGroup = {
  id: RuntimeToolGroupId;
  title: string;
  tools: RuntimeToolPresentation[];
};

const GROUP_TITLES: Record<RuntimeToolGroupId, string> = {
  provided: "Pivan-provided",
  detected: "Not Pivan-provided",
};

const PROVIDED_ORIGIN_LABELS: Record<string, string> = {
  "Pivan-managed": "Pivan-managed",
  managed: "Pivan-managed",
  bundled: "bundled with Pivan",
};

const DETECTED_ORIGIN_LABELS: Record<string, string> = {
  fallback: "fallback, not Pivan-managed",
  system: "system override",
  "app PATH": "found on app PATH",
  "known location": "found in known location",
  external: "external, not found",
};

const UNKNOWN_ORIGIN_LABELS: Record<string, string> = {
  "managed / compatible fallback": "selection unavailable, provenance unknown",
  unknown: "provenance unknown",
};

const NOT_BUNDLED_TOOL_IDS: ReadonlySet<RuntimeToolDiagnostic["id"]> = new Set(["node", "npm"]);

function presentRuntimeTool(tool: RuntimeToolDiagnostic): RuntimeToolPresentation {
  const providedLabel = PROVIDED_ORIGIN_LABELS[tool.source];
  if (providedLabel) {
    return { tool, group: "provided", originLabel: providedLabel, notBundled: false };
  }
  const originLabel =
    DETECTED_ORIGIN_LABELS[tool.source] ??
    UNKNOWN_ORIGIN_LABELS[tool.source] ??
    `unrecognized origin "${tool.source}"`;
  return {
    tool,
    group: "detected",
    originLabel,
    notBundled: NOT_BUNDLED_TOOL_IDS.has(tool.id),
  };
}

function runtimeToolSortKey(presentation: RuntimeToolPresentation) {
  if (presentation.group === "provided") return 0;
  if (presentation.tool.id === "node") return 1;
  if (presentation.tool.id === "npm") return 2;
  return 3;
}

export function groupRuntimeTools(tools: RuntimeToolDiagnostic[]): RuntimeToolGroup[] {
  const ordered = tools
    .map(presentRuntimeTool)
    .sort((a, b) => runtimeToolSortKey(a) - runtimeToolSortKey(b));
  return (Object.keys(GROUP_TITLES) as RuntimeToolGroupId[])
    .map((id) => ({
      id,
      title: GROUP_TITLES[id],
      tools: ordered.filter((presentation) => presentation.group === id),
    }))
    .filter((group) => group.tools.length > 0);
}

function runtimeToolCopyLines(tools: RuntimeToolDiagnostic[]) {
  return groupRuntimeTools(tools).flatMap((group) => [
    `${group.title}:`,
    ...group.tools.map(
      (presentation) => `  ${presentation.tool.label}: ${formatRuntimeTool(presentation)}`,
    ),
  ]);
}

export function formatRuntimeTool(presentation: RuntimeToolPresentation) {
  const { tool, originLabel, notBundled } = presentation;
  const details = [
    originLabel,
    notBundled ? "not bundled with Pivan" : null,
    tool.status,
    `version ${valueOrDash(tool.version)}`,
    valueOrDash(tool.path),
  ].filter((detail): detail is string => Boolean(detail));
  return `${details.join(" · ")}${tool.reason ? ` — ${tool.reason}` : ""}`;
}
