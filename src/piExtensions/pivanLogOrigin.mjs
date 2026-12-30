import {
  createBashToolDefinition,
  createLocalBashOperations,
  SettingsManager,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { mkdtemp, open, rm } from "node:fs/promises";
import { constants } from "node:fs";
import process from "node:process";
import { Buffer } from "node:buffer";
import { setInterval, clearInterval, setTimeout, clearTimeout } from "node:timers";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";

const OBSERVE_RECEIPT_MS = 50;
const INFER_READS_MS = 250;
const READABLE_ENVIRONMENT = ["HOME", "TMPDIR", "PIVAN_BUILTIN_SKILLS_ROOT"];

async function inferredReads(command, origin, result) {
  let timer;
  try {
    const { inferBashReads } = await import("./bashReadEstimate.ts");
    return await Promise.race([
      inferBashReads(
        command,
        {
          ...origin,
          values: {
            ...Object.fromEntries(
              READABLE_ENVIRONMENT.filter((name) => process.env[name]).map((name) => [
                name,
                process.env[name],
              ]),
            ),
            ...origin.values,
          },
        },
        process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT,
        {
          text: result.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
          truncated: Boolean(result.details?.truncation?.truncated),
          failed: Boolean(result.isError),
        },
      ),
      new Promise((done) => {
        timer = setTimeout(done, INFER_READS_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
const MAX_ORIGIN_BYTES = 64 * 1024;
const capturePrefix = `{
  __pivan_log_capture_status=$?
  if [ "$(builtin type -t __pivan_capture_log_origin)" = function ]; then
    __pivan_capture_log_origin "$__pivan_log_capture_status"
  else
    unset PIVAN_LOG_ORIGIN_RECEIPT PIVAN_LOG_ORIGIN_CALL PIVAN_LOG_ORIGIN_INVOCATION PIVAN_LOG_ORIGIN_SESSION PIVAN_LOG_OWNER_WORKSPACE PIVAN_GIT_DIAGNOSTIC_SESSION PIVAN_GIT_DIAGNOSTIC_CALL
    (exit "$__pivan_log_capture_status")
  fi
} >/dev/null 2>&1`;

function freshBashEnvironment(env) {
  const result = { ...env };
  for (const name of [
    "PIVAN_GIT_DIAGNOSTIC_SESSION",
    "PIVAN_GIT_DIAGNOSTIC_CALL",
    "PIVAN_GIT_PARENT_OPERATION",
    "PIVAN_LOG_ORIGIN_SESSION",
    "PIVAN_LOG_ORIGIN_CALL",
    "PIVAN_LOG_ORIGIN_RECEIPT",
    "PIVAN_LOG_ORIGIN_INVOCATION",
    "PIVAN_LOG_OWNER_WORKSPACE",
    "PIVAN_LOADED_SHELL_CONTEXT",
  ])
    delete result[name];
  return result;
}

export default function pivanLogOrigin(pi, beforeBashSpawn) {
  let settings;
  const configure = (_event, ctx) => {
    settings = SettingsManager.create(ctx.cwd, getAgentDir(), {
      projectTrusted: ctx.isProjectTrusted(),
    });
  };
  pi.on("session_start", configure);
  pi.on("session_switch", configure);
  pi.registerTool({
    ...createBashToolDefinition(process.cwd()),
    async execute(toolCallId, args, signal, onUpdate, ctx) {
      configure(undefined, ctx);
      const prefix = settings.getShellCommandPrefix();
      const shellPath = settings.getShellPath();
      const guardedOperations = (internalPrefix) => ({
        async exec(command, cwd, options) {
          await beforeBashSpawn?.(
            { command, cwd, env: options.env ?? { ENV: "unavailable" } },
            { shellPath, configuredPrefix: prefix, userCommand: args.command, internalPrefix },
          );
          return createLocalBashOperations({ shellPath }).exec(command, cwd, options);
        },
      });
      if (
        (shellPath && !/^bash(?:\.exe)?$/.test(basename(shellPath))) ||
        process.env.SHELLOPTS?.split(":").includes("errexit") ||
        /\bset\b[^;\n]*(?:-[A-Za-z]*e[A-Za-z]*|\berrexit\b)/.test(prefix ?? "") ||
        /BASH_XTRACEFD|\b(?:trap|source|eval|declare|typeset|readonly|function|alias|shopt)\b|\b[A-Za-z_][A-Za-z_0-9]*\s*\(\)\s*\{/.test(
          prefix ?? "",
        )
      ) {
        return createBashToolDefinition(ctx.cwd, {
          shellPath,
          commandPrefix: prefix,
          operations: guardedOperations(undefined),
          spawnHook: (context) => ({
            ...context,
            env: freshBashEnvironment(context.env),
          }),
        }).execute(toolCallId, args, signal, onUpdate, ctx);
      }
      const directory = await mkdtemp(join(tmpdir(), "pivan-tool-origin-"));
      const receipt = join(directory, "origin.json");
      const invocationId = randomUUID();
      const sessionId = ctx.sessionManager.getSessionId();
      let origin;
      let last = { content: [], details: undefined };
      let observation;
      let disposed = false;
      const observe = () => {
        if (origin || disposed) return Promise.resolve();
        if (observation) return observation;
        observation = (async function observeReceiptIfAvailable() {
          try {
            const file = await open(
              receipt,
              constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
            );
            try {
              const metadata = await file.stat();
              const size = metadata.size;
              if (!metadata.isFile() || size > MAX_ORIGIN_BYTES) return;
              const buffer = Buffer.alloc(size);
              const { bytesRead } = await file.read(buffer, 0, size, 0);
              const value = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
              if (
                disposed ||
                value.invocationId !== invocationId ||
                value.toolCallId !== toolCallId ||
                value.sessionId !== sessionId ||
                !value.workspaceRoot ||
                !value.cwd
              )
                return;
              origin = {
                workspaceRoot: value.workspaceRoot,
                cwd: value.cwd,
                values: value.values,
                pathAliases: value.pathAliases,
                sessionId,
                toolCallId,
              };
              pi.appendEntry("pivan-tool-origin", { schemaVersion: 1, ...origin });
              onUpdate?.({
                ...last,
                details: { ...last.details, pivanOrigin: origin, pivanOriginOnly: true },
              });
            } finally {
              await file.close();
            }
          } catch {
            return;
          }
        })().finally(() => {
          observation = undefined;
        });
        return observation;
      };
      const timer = setInterval(() => {
        void observe();
      }, OBSERVE_RECEIPT_MS);
      const delegate = createBashToolDefinition(ctx.cwd, {
        shellPath,
        commandPrefix: prefix ? `${prefix}\n${capturePrefix}` : capturePrefix,
        operations: guardedOperations(capturePrefix),
        spawnHook: (context) => ({
          ...context,
          env: {
            ...freshBashEnvironment(context.env),
            PIVAN_LOG_ORIGIN_RECEIPT: receipt,
            PIVAN_LOG_ORIGIN_CALL: toolCallId,
            PIVAN_LOG_ORIGIN_INVOCATION: invocationId,
            PIVAN_LOG_ORIGIN_SESSION: sessionId,
            PIVAN_LOG_OWNER_WORKSPACE: process.env.PIVAN_WORKSPACE_ROOT || ctx.cwd,
          },
        }),
      });
      try {
        const result = await delegate.execute(
          toolCallId,
          args,
          signal,
          (update) => {
            last = update;
            onUpdate?.(update);
          },
          ctx,
        );
        await observe();
        if (!origin) return result;
        const pivanInferredReads =
          typeof args?.command === "string"
            ? await inferredReads(args.command, origin, result)
            : undefined;
        return {
          ...result,
          details: {
            ...result.details,
            pivanOrigin: origin,
            ...(pivanInferredReads ? { pivanInferredReads } : {}),
          },
        };
      } finally {
        clearInterval(timer);
        await observe();
        disposed = true;
        await rm(directory, { recursive: true, force: true });
      }
    },
  });
}
