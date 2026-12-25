import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  bindBashContext,
  trustedSystemExecutable,
  type SpawnContext,
} from "./toolBoundaryContext.ts";
import { canonicalObserver } from "./toolBoundaryPaths.ts";
import { piToolPathSpellings } from "./toolBoundaryPiPaths.ts";
import {
  classifyBash,
  decision as parserDecision,
  type GuardDecision,
} from "./toolBoundaryPolicy.ts";
import { resolveAllowedRoots } from "./toolBoundaryRoots.ts";
import { decideBaselineBash, decideBaselineTool } from "./toolBoundaryBaseline.ts";
import type { BoundaryDecision, ProtectedContext } from "./toolBoundaryProtected.ts";

type ToolCallEvent = { toolName: string; input: unknown };
type PiLikeApi = {
  appendEntry?(type: string, data: unknown): void;
  on(eventName: "cache_warming_decision", handler: () => { action: "stop" } | undefined): void;
  on(
    eventName: "tool_call",
    handler: (
      event: ToolCallEvent,
      ctx: { cwd?: string; ui?: { notify?: (message: string, level?: string) => void } },
    ) => unknown,
  ): void;
};
type GuardMode = "baseline" | "shadow" | "strict";
function guardConfiguration(previous: GuardMode): {
  enabled: boolean;
  mode: GuardMode;
  valid: boolean;
} {
  const path = process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG;
  try {
    const config = path ? JSON.parse(readFileSync(path, "utf8")) : null;
    if (!config || config.schemaVersion !== 1 || typeof config.enabled !== "boolean")
      throw new Error("config");
    const mode = config.mode ?? (previous === "baseline" ? "baseline" : undefined);
    if (!["baseline", "shadow", "strict"].includes(mode))
      return { enabled: true, mode: "strict", valid: false };
    return { enabled: config.enabled, mode, valid: true };
  } catch {
    return { enabled: true, mode: previous, valid: false };
  }
}

function cacheWarmingExplicitlyEnabled(): boolean {
  try {
    const home = homedir();
    const agentDir = process.env.PI_CODING_AGENT_DIR
      ? process.env.PI_CODING_AGENT_DIR.replace(/^~(?=\/|$)/, home)
      : join(home, ".pi", "agent");
    const settings: unknown = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    return (
      settings !== null &&
      typeof settings === "object" &&
      "cacheWarming" in settings &&
      (settings.cacheWarming === "streaming" || settings.cacheWarming === "idle")
    );
  } catch {
    return false;
  }
}

function structuredDecision(event: ToolCallEvent, cwd: string): GuardDecision {
  if (event.toolName === "web_search")
    return parserDecision("permitted", "web-search", [event.toolName]);
  if (!["read", "write", "edit", "ls"].includes(event.toolName))
    return parserDecision("unknown", "tool-schema-unsupported");
  const input = event.input as { path?: unknown } | null;
  const raw = input?.path ?? (event.toolName === "ls" ? "." : undefined);
  if (typeof raw !== "string" || !raw) return parserDecision("unknown", "path-field-missing");
  const roots = resolveAllowedRoots({ cwd });
  if (raw.startsWith("file:") || (raw.startsWith("~") && !roots.home))
    return parserDecision("unknown", "path-syntax-unsupported");
  const { toolName } = event;
  const role = toolName === "write" || toolName === "edit" ? "write" : "read-candidate";
  const observe = canonicalObserver(roots);
  let hasRequiredEntry = toolName === "write";
  for (const spelling of piToolPathSpellings(toolName, raw)) {
    const path = resolve(cwd, spelling.replace(/^~(?=\/|$)/, roots.home || "~"));
    const outcome = observe(path, cwd, role);
    if (outcome !== "permitted") return parserDecision(outcome, "structured-path", [toolName]);
    if (toolName === "edit" && observe(path, cwd, "read-candidate") !== "permitted")
      return parserDecision("unknown", "structured-path", [toolName]);
    hasRequiredEntry ||= observe(path, cwd, "read") === "permitted";
  }
  return parserDecision(hasRequiredEntry ? "permitted" : "unknown", "structured-path", [toolName]);
}

export default function pivanToolBoundaryGuard(pi: PiLikeApi, delegatedBash = false) {
  let lastMode: GuardMode = "baseline";
  let shadowCount = 0;
  let shadowActive = true;
  const counts: Record<string, number> = {};
  const config = () => {
    const current = guardConfiguration(lastMode);
    lastMode = current.mode;
    return current;
  };
  const record = (baseline: BoundaryDecision, proposed: GuardDecision, elapsedMs: number) => {
    if (!shadowActive || shadowCount >= 500) return;
    shadowCount++;
    const key = `${baseline.action}:${proposed.outcome}:${baseline.action === "block" ? baseline.reasonCode : proposed.reasonCode}`;
    counts[key] = (counts[key] || 0) + 1;
    try {
      pi.appendEntry?.("pivan-boundary-shadow", {
        schemaVersion: 1,
        sampleCount: shadowCount,
        counts: { ...counts },
        elapsedMs: Math.round(elapsedMs * 100) / 100,
      });
    } catch {
      shadowActive = false;
    }
    if (elapsedMs > 250 || ["parser-unavailable", "parser-limit"].includes(proposed.reasonCode))
      shadowActive = false;
  };
  pi.on("cache_warming_decision", () =>
    cacheWarmingExplicitlyEnabled() ? undefined : { action: "stop" },
  );
  const baselineContext = (
    cwd: string,
    literals: Record<string, string> = {},
  ): ProtectedContext => {
    const roots = resolveAllowedRoots({ cwd });
    return {
      cwd,
      home: roots.home,
      repositoriesRoot: roots.repositoriesRoot,
      worktreeRoot: roots.worktreeRoot,
      literals: {
        ...(roots.bundledSkillsRoot ? { PIVAN_BUILTIN_SKILLS_ROOT: roots.bundledSkillsRoot } : {}),
        ...literals,
      },
    };
  };
  pi.on("tool_call", async (event, ctx) => {
    const current = config();
    if (!current.enabled) return undefined;
    const command = (event.input as { command?: unknown } | null)?.command;
    let literals: Record<string, string> = {};
    if (event.toolName === "bash" && typeof command === "string") {
      const binding = bindBashContext(
        { command, cwd: ctx.cwd || "", env: process.env },
        { userCommand: command, manifestPath: process.env.PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT },
      );
      if (binding.outcome === "complete") literals = binding.context.literals;
    }
    const baseline = await decideBaselineTool(
      event.toolName,
      event.input,
      baselineContext(ctx.cwd || process.cwd(), literals),
      process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT,
    );
    if (baseline.fallback)
      ctx.ui?.notify?.(
        `Pivan tool boundary used literal fallback: ${baseline.fallback}`,
        "warning",
      );
    if (current.mode === "shadow" && shadowActive && shadowCount < 500) {
      const started = performance.now();
      let proposed: GuardDecision;
      try {
        proposed =
          event.toolName === "bash"
            ? parserDecision("unknown", "blocked-before-dispatch", [], false, "missing")
            : structuredDecision(event, ctx.cwd || "");
      } catch {
        proposed = parserDecision("unknown", "classification-error");
      }
      if (event.toolName !== "bash" || baseline.action === "block")
        record(baseline, proposed, performance.now() - started);
    }
    if (baseline.action === "block") {
      ctx.ui?.notify?.(
        `Pivan tool boundary blocked ${event.toolName}: ${baseline.reasonCode} (${baseline.matchedRoot})`,
        "warning",
      );
      return { block: true, reason: baseline.reason };
    }
    if (current.mode === "strict") {
      if (!current.valid)
        return { block: true, reason: "Pivan strict tool boundary: config-unavailable" };
      if (event.toolName === "bash") {
        if (!delegatedBash)
          return { block: true, reason: "Pivan strict tool boundary: bash-adapter-unavailable" };
      } else {
        const proposed = structuredDecision(event, ctx.cwd || "");
        if (proposed.outcome !== "permitted")
          return {
            block: true,
            reason: `Pivan strict tool boundary: ${proposed.reasonCode} (${proposed.outcome})`,
          };
      }
    }
    return undefined;
  });
  return async (
    spawn: SpawnContext,
    options: {
      shellPath?: string;
      configuredPrefix?: string;
      userCommand: string;
      internalPrefix?: string;
    },
  ) => {
    const current = config();
    if (!current.enabled) return;
    const started = performance.now();
    let proposed: GuardDecision;
    let literals: Record<string, string> = {};
    try {
      const binding = bindBashContext(spawn, {
        ...options,
        manifestPath: process.env.PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT,
      });
      if (binding.outcome === "complete") literals = binding.context.literals;
      const baseline = await decideBaselineBash(
        options.userCommand,
        baselineContext(spawn.cwd, literals),
        process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT,
      );
      if (baseline.action === "block") throw new Error(baseline.reason);
      if (
        current.mode === "baseline" ||
        (current.mode === "shadow" && (!shadowActive || shadowCount >= 500))
      )
        return;
      proposed = !current.valid
        ? parserDecision("unknown", "config-unavailable")
        : binding.outcome === "unknown"
          ? parserDecision("unknown", binding.reasonCode, [], true, "partial")
          : await classifyBash(
              options.userCommand,
              {
                ...binding.context,
                observe: canonicalObserver(resolveAllowedRoots({ cwd: spawn.cwd })),
                trustedExecutable: trustedSystemExecutable,
              },
              process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT,
            );
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Blocked by Pivan tool boundary:"))
        throw error;
      proposed = parserDecision("unknown", "classification-error");
    }
    if (current.mode === "shadow") {
      record({ action: "allow" }, proposed, performance.now() - started);
      return;
    }
    if (proposed.outcome !== "permitted")
      throw new Error(`Pivan strict tool boundary: ${proposed.reasonCode} (${proposed.outcome})`);
  };
}
