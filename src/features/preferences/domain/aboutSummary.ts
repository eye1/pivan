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
  workspaceDriftSummary: string,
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
      ? tools.map((tool) => `${tool.label}: ${formatRuntimeTool(tool)}`)
      : [toolError ? `Unavailable: ${toolError}` : "Loading…"]),
    workspaceDriftSummary,
    ...startupWarningLines,
    workspaceSelectionSummary,
  ].join("\n");
}

export function formatRuntimeTool(tool: RuntimeToolDiagnostic) {
  return `${tool.source} · ${tool.status} · ${valueOrDash(tool.version)} · ${valueOrDash(tool.path)}${tool.reason ? ` — ${tool.reason}` : ""}`;
}
