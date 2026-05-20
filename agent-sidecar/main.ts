/**
 * RepoHub Agent Sidecar — runs a full pi AgentSession via the SDK.
 */
import { createInterface } from "node:readline";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  createAgentSessionServices,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  AuthStorage,
  DefaultResourceLoader,
  ModelRegistry,
  SessionManager,
  SettingsManager,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { computeEditsDiff } from "./edit-diff-inline.js";

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
type Model<T = unknown> = { id: string; provider: string; name: string; [key: string]: unknown };

const SID = "sidecar-1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

function emit(type: string, extra: AnyRecord = {}) {
  process.stdout.write(JSON.stringify({ type, ...extra }) + "\n");
}

function emitResponse(command: string, data: unknown, requestId?: string) {
  const obj: AnyRecord = { type: "response", command, success: true, data };
  if (requestId) obj.id = requestId;
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function emitError(command: string, message: string, requestId?: string) {
  const obj: AnyRecord = {
    type: "response", command, success: false, data: null, error: message,
  };
  if (requestId) obj.id = requestId;
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function loadClaudeCommandContent(cwd: string, cmdName: string): string | null {
  const cmdPath = join(cwd, ".claude", "commands", `${cmdName}.md`);
  try { if (existsSync(cmdPath)) return readFileSync(cmdPath, "utf-8"); } catch { /* */ }
  return null;
}

function extractText(content: AnyRecord[] | undefined): string {
  if (!Array.isArray(content)) return "";
  const textParts: string[] = [];
  const toolParts: string[] = [];
  for (const block of content) {
    if (block.type === "text") {
      textParts.push(String(block.text ?? ""));
    } else if (block.type === "tool_use") {
      toolParts.push(`[${block.name ?? "tool"}: ${JSON.stringify(block.input ?? {}).slice(0, 40)}]`);
    }
  }
  return [...textParts, ...toolParts].join(" ").slice(0, 200);
}

function buildTreeEntries(
  entries: AnyRecord[],
  currentPath: string[],
  leafId: string | null,
): AnyRecord[] {
  // Keep ALL entry types so parentId chain stays intact for tree hierarchy.
  // Non-message entries (model_change, thinking_level_change) only serve as
  // tree nodes — the frontend will render only message-type entries.
  return entries.map((e: AnyRecord) => {
    const msg = e.message as AnyRecord | undefined;
    const role = (msg?.role as string) ?? (e.type as string);
    const text = extractText(msg?.content as AnyRecord[] | undefined);
    const allChildren = entries.filter((ce: AnyRecord) => String(ce.parentId) === String(e.id)).length;
    return {
      id: e.id as string,
      parentId: (e.parentId as string) ?? null,
      type: (e.type as string) ?? "unknown",
      role,
      text: text || (msg ? `(${role})` : `[${e.type ?? "unknown"}]`),
      isCurrent: currentPath.includes(e.id as string),
      isLeaf: leafId === e.id,
      childCount: allChildren,
    };
  });
}

// ── Main ──

async function main() {
  const cwd = process.env.SIDECAR_CWD ?? process.cwd();
  const authStorage = AuthStorage.create();
  const modelRegistry = ModelRegistry.create(authStorage);
  const settingsManager = SettingsManager.create(cwd, getAgentDir());
  const loader = new DefaultResourceLoader({ cwd, agentDir: getAgentDir(), settingsManager });
  await loader.reload();
  const reloadLoader = () => { loader.reload().catch(() => {}); };

  const sessionMgr = SessionManager.create(cwd);

  // Runtime factory for session replacement (fork/new/switch)
  const createRuntime = async (opts: AnyRecord) => {
    const services = await createAgentSessionServices({
      cwd: opts.cwd as string,
      agentDir: getAgentDir(),
      settingsManager,
    });
    return {
      ...(await createAgentSessionFromServices({
        services,
        sessionManager: opts.sessionManager,
        sessionStartEvent: opts.sessionStartEvent,
      })),
      services,
      diagnostics: services.diagnostics,
    };
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const runtime: any = await createAgentSessionRuntime(createRuntime as any, {
    cwd,
    agentDir: getAgentDir(),
    sessionManager: sessionMgr,
  });

  let currentThinkingLevel: ThinkingLevel = "medium";
  let currentModel: { provider: string; id: string } | null = null;
  let currentPrompt: Promise<void> | null = null;
  let unsubscribeSession: (() => void) | null = null;

  function subscribeSession(s: { subscribe: (fn: (event: unknown) => void) => () => void }) {
    if (unsubscribeSession) { unsubscribeSession(); }
    unsubscribeSession = s.subscribe((event) => {
      const e = event as AnyRecord;
      const payload: AnyRecord = { _sid: SID, ...e };

      // For edit tools, compute the diff preview (same as pi CLI)
      if (e.type === "tool_execution_start" && e.toolName === "edit") {
        const args = e.args as AnyRecord;
        const editPath = (args?.file_path as string) ?? (args?.path as string);
        const edits = Array.isArray(args?.edits) ? args.edits as Array<{ oldText: string; newText: string }>
          : args?.edit ? [args.edit as { oldText: string; newText: string }] : null;
        if (editPath && edits && edits.length > 0) {
          computeEditsDiff(editPath, edits, cwd).then((diffResult) => {
            if (typeof diffResult === "string") {
              payload._editDiff = diffResult;
            }
            emit(e.type as string, payload);
          }).catch(() => {
            emit(e.type as string, payload);
          });
          return;
        }
      }

      emit(e.type as string, payload);
    });
  }

  subscribeSession(runtime.session);
  emit("ready");

  const rl = createInterface({ input: process.stdin, terminal: false });

  // ── Command loop ──

  for await (const line of rl) {
    if (!line.trim()) continue;
    let cmd: AnyRecord;
    try { cmd = JSON.parse(line); } catch { console.error(`Invalid JSON: ${line}`); continue; }

    const type = cmd.type as string;
    const requestId = cmd.id as string | undefined;

    try {
      switch (type) {

        // ── Prompt (non-blocking) ──
        case "prompt": {
          let message = cmd.message as string;
          if (message.startsWith("/")) {
            const cmdName = message.slice(1).split(/\s+/)[0].toLowerCase();
            const claudeContent = loadClaudeCommandContent(cwd, cmdName);
            if (claudeContent) {
              message = `${claudeContent}\n\n---\n${message}`;
            } else {
              const promptsResult = loader.getPrompts() as AnyRecord;
              const prompts = (promptsResult?.prompts ?? []) as AnyRecord[];
              const match = prompts.find((t: AnyRecord) => t.name.toLowerCase() === cmdName);
              if (match?.content) {
                message = `${match.content}\n\n---\n${message}`;
              } else {
                message = message.slice(1).trimStart();
              }
            }
          }
          currentPrompt = runtime.session.prompt(message).finally(() => { currentPrompt = null; });
          break;
        }

        // ── Abort ──
        case "abort": {
          if (currentPrompt) { await runtime.session.abort(); currentPrompt = null; }
          break;
        }

        // ── Models ──
        case "get_available_models": {
          const models = modelRegistry.getAvailable() as unknown as Model[];
          const serialized = models.map((m) => ({
            id: m.id, provider: m.provider, name: m.name,
            api: (m as AnyRecord).api, baseUrl: (m as AnyRecord).baseUrl,
            reasoning: (m as AnyRecord).reasoning,
            contextWindow: (m as AnyRecord).contextWindow,
            maxTokens: (m as AnyRecord).maxTokens, cost: (m as AnyRecord).cost,
          }));
          emitResponse("get_available_models", { models: serialized }, requestId);
          break;
        }

        case "set_model": {
          const provider = cmd.provider as string;
          const modelId = cmd.modelId as string;
          const model = modelRegistry.find(provider, modelId);
          if (!model) emitError("set_model", `Model ${provider}/${modelId} not found`, requestId);
          else {
            await runtime.session.setModel(model);
            currentModel = { provider, id: modelId };
            emitResponse("set_model", { provider, id: modelId }, requestId);
          }
          break;
        }

        // ── State ──
        case "get_state": {
          const sess = runtime.session as AnyRecord;
          const m = (sess.model ?? currentModel) as AnyRecord | undefined;
          if (m && !currentModel) currentModel = { provider: m.provider as string, id: m.id as string };
          let stats: { tokens?: { total?: number }; cost?: number } = {};
          try { stats = sess.getSessionStats?.() ?? {}; } catch { /* ignore */ }
          const contextWindow = (m?.contextWindow as number) ?? 0;
          emitResponse("get_state", {
            model: m ? { provider: m.provider, id: m.id } : null,
            thinkingLevel: currentThinkingLevel,
            tokensUsed: stats.tokens?.total ?? 0,
            contextWindow,
            cost: stats.cost ?? 0,
          }, requestId);
          break;
        }

        // ── Extensions ──
        case "get_extensions": {
          const extResult = loader.getExtensions() as AnyRecord;
          const extList = (extResult?.extensions as AnyRecord[]) ?? [];
          emitResponse("get_extensions", {
            extensions: extList.map(e => ({ name: e.name, path: e.path })),
          }, requestId);
          break;
        }

        // ── Thinking ──
        case "set_thinking_level": {
          const level = cmd.level as ThinkingLevel;
          runtime.session.setThinkingLevel(level);
          currentThinkingLevel = level;
          emitResponse("set_thinking_level", { level }, requestId);
          break;
        }

        case "cycle_thinking_level": {
          const level = runtime.session.cycleThinkingLevel();
          if (level) currentThinkingLevel = level;
          emitResponse("cycle_thinking_level", { level: level ?? null }, requestId);
          break;
        }

        // ── Session management ──
        case "new_session": {
          await (runtime as AnyRecord).newSession({});
          subscribeSession(runtime.session);
          emitResponse("new_session", {}, requestId);
          break;
        }

        case "clone": {
          await (runtime as AnyRecord).clone();
          subscribeSession(runtime.session);
          emitResponse("clone", {}, requestId);
          break;
        }

        case "reload": {
          reloadLoader();
          emitResponse("reload", {}, requestId);
          break;
        }

        case "session_info": {
          const sess = runtime.session as AnyRecord;
          const m = sess.model as AnyRecord | undefined;
          let stats: { tokens?: { total?: number; input?: number; output?: number }; cost?: number } = {};
          try { stats = sess.getSessionStats?.() ?? {}; } catch { /* ignore */ }
          emitResponse("session_info", {
            model: m ? `${m.provider}/${m.id}` : "unknown",
            tokens: stats.tokens?.total ?? 0,
            cost: stats.cost ?? 0,
            sessionFile: sess.sessionManager?.getSessionFile?.() as string ?? "",
          }, requestId);
          break;
        }

        case "list_sessions": {
          const sessions = await SessionManager.list(cwd);
          emitResponse("list_sessions", {
            sessions: sessions.map(s => ({
              id: s.id,
              path: s.path,
              label: s.name || s.firstMessage || s.id,
              timestamp: s.created?.toISOString() ?? "",
            })),
          }, requestId);
          break;
        }

        case "resume_session": {
          const sessionPath = cmd.sessionPath as string;
          await (runtime as AnyRecord).switchSession(sessionPath);
          subscribeSession(runtime.session);
          emitResponse("resume_session", {}, requestId);
          break;
        }

        case "compact": {
          try {
            emitResponse("compact_status", { status: "compacting" }, requestId);
            await runtime.session.compact();
            emitResponse("compact", { success: true }, requestId);
          } catch (e) {
            emitError("compact", `Compaction failed: ${(e as Error).message}`, requestId);
          }
          break;
        }

        case "cycle_model": {
          await runtime.session.cycleModel();
          emitResponse("cycle_model", {}, requestId);
          break;
        }

        case "session_branch": {
          const entryId = cmd.entryId as string;
          await (runtime as AnyRecord).fork(entryId);
          subscribeSession(runtime.session);
          emitResponse("session_branch", { entryId }, requestId);
          break;
        }

        case "switch_session": {
          const path = cmd.path as string;
          await (runtime as AnyRecord).switchSession(path);
          subscribeSession(runtime.session);
          emitResponse("switch_session", { path }, requestId);
          break;
        }

        // ── Commands list ──
        case "get_commands": {
          const promptsResult = loader.getPrompts() as AnyRecord;
          const skillsResult = loader.getSkills() as AnyRecord;
          const prompts = (promptsResult?.prompts ?? []) as AnyRecord[];
          const skills = (skillsResult?.skills ?? []) as AnyRecord[];
          const commands: AnyRecord[] = [];
          // Built-in commands (supported in GUI)
          const builtins = [
            { name: "settings", description: "Open settings menu" },
            { name: "model", description: "Select model (opens selector UI)" },
            { name: "fork", description: "Browse and fork session entries" },
            { name: "new", description: "Start a new session" },
            { name: "compact", description: "Manually compact the session context" },
            { name: "name", description: "Rename current tab" },
            { name: "session", description: "Show session info and stats" },
            { name: "resume", description: "Resume a past session" },
            { name: "reload", description: "Reload extensions, skills, prompts, and themes" },
            { name: "login", description: "Configure provider authentication (CLI only)" },
            { name: "logout", description: "Remove provider authentication (CLI only)" },
          ];
          for (const b of builtins) {
            commands.push({ ...b, source: "builtin" });
          }
          // CLI commands from .claude/commands/
          const cmdDir = join(cwd, ".claude", "commands");
          if (existsSync(cmdDir)) {
            try {
              for (const f of readdirSync(cmdDir)) {
                if (f.endsWith(".md")) {
                  const name = f.replace(/\.md$/, "");
                  const content = readFileSync(join(cmdDir, f), "utf-8");
                  const descMatch = content.match(/^# (.+)/m);
                  commands.push({ name, description: descMatch?.[1] ?? "", source: "claude-command" });
                }
              }
            } catch { /* ignore */ }
          }
          // Prompts and skills
          for (const p of prompts) {
            commands.push({ name: p.name, description: p.description ?? "", source: "prompt" });
          }
          for (const s of skills) {
            commands.push({ name: `skill:${s.name}`, description: s.description ?? "", source: "skill" });
          }
          commands.sort((a, b) => (a.name as string).localeCompare(b.name as string));
          emitResponse("get_commands", { commands }, requestId);
          break;
        }

        // ── Settings ──
        case "get_settings": {
          const agent = (runtime.session as AnyRecord).agent as AnyRecord;
          const supportedLevels = (agent?.getSupportedThinkingLevels as (() => ThinkingLevel[]) | undefined)?.() ?? ["off", "minimal", "low", "medium", "high", "xhigh"];
          const settings: AnyRecord = {
            thinkingLevel: settingsManager.getDefaultThinkingLevel(),
            thinkingLevels: supportedLevels,
            compactionEnabled: settingsManager.getCompactionEnabled(),
            retryEnabled: settingsManager.getRetryEnabled(),
            hideThinking: settingsManager.getHideThinkingBlock(),
            enableSkillCommands: settingsManager.getEnableSkillCommands(),
            autoResizeImages: settingsManager.getImageAutoResize(),
            blockImages: settingsManager.getBlockImages(),
          };
          emitResponse("get_settings", { settings }, requestId);
          break;
        }

        case "set_setting": {
          const key = cmd.key as string;
          const value = cmd.value;
          const setters: AnyRecord = {
            thinkingLevel: (v: ThinkingLevel) => { settingsManager.setDefaultThinkingLevel(v); },
            compactionEnabled: (v: boolean) => { settingsManager.setCompactionEnabled(v); },
            retryEnabled: (v: boolean) => { settingsManager.setRetryEnabled(v); },
            hideThinking: (v: boolean) => { settingsManager.setHideThinkingBlock(v); },
            enableSkillCommands: (v: boolean) => { settingsManager.setEnableSkillCommands(v); reloadLoader(); },
            autoResizeImages: (v: boolean) => { settingsManager.setImageAutoResize(v); },
            blockImages: (v: boolean) => { settingsManager.setBlockImages(v); },
          };
          if (setters[key]) { setters[key](value); emitResponse("set_setting", { key, value }, requestId); }
          else emitError("set_setting", `Unknown setting: ${key}`, requestId);
          break;
        }

        // ── Tree ──
        case "get_session_tree": {
          const currentMgr = (runtime.session as AnyRecord).sessionManager as AnyRecord;
          let entries = (currentMgr.getEntries?.() ?? []) as AnyRecord[];
          const currentPath = (currentMgr.getBranch?.() ?? []) as string[];
          const leafId = (currentMgr.getLeafId?.() ?? null) as string | null;

          // Use only the current session's tree (matches CLI behavior —
          // cross-session entry linking not supported by SDK)
          const treeData = buildTreeEntries(entries, currentPath, leafId);
          emitResponse("get_session_tree", { entries: treeData, path: currentPath }, requestId);
          break;
        }

        // ── Close ──
        case "close": {
          runtime.session.dispose();
          emit("closed");
          process.exit(0);
          break;
        }

        default: { console.error(`Unknown command: ${type}`); break; }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Command ${type} error: ${msg}`);
      emitError(type, msg, requestId);
    }
  }
}

main().catch((err) => { console.error("Sidecar fatal:", err); process.exit(1); });
