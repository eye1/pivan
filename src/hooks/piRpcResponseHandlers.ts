import type { AppDispatch } from "../store/store";
import {
  clearActivity,
  sessionError,
  sessionPathUpdated,
  statusReceived,
  turnIdle,
} from "../store/slices/piRpcSlice";
import type {
  AvailableModel,
  PiResumeSessionSummary,
  PiRpcResponsePayload,
  TreeEntry,
} from "../types/piRpc";
import type { PiRpcEventSetters } from "./usePiRpcEvents";
import { refreshPiRpcCommands, refreshPiRpcSessionSnapshot } from "../services/piRpcRefresh";
import { confirmedPiSessionName } from "../lib/piSessionName";
import { normalizeThinkingLevel } from "../lib/piSessionStatus";

interface CommandEntry {
  name: string;
  description: string;
  source: string;
}

export type SetRpcCommands = (commands: CommandEntry[]) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringField(value: unknown, field: string): string | null {
  if (!isRecord(value)) return null;
  const candidate = value[field];
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

function codeField(value: unknown, field: string): string | null {
  if (!isRecord(value)) return null;
  const candidate = value[field];
  if (typeof candidate === "number" && Number.isFinite(candidate)) return String(candidate);
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

function providerRawDetailFromErrorLike(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const metadata = value.metadata;
  return stringField(metadata, "raw") ?? stringField(value, "raw");
}

function textMentionsProviderRateLimitError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("provider returned error") ||
    lower.includes("rate-limited") ||
    lower.includes("rate limited") ||
    lower.includes("rate limit") ||
    lower.includes("upstream_provider_shared_pool") ||
    lower.includes("limit_source") ||
    lower.includes("code 429") ||
    lower.includes("status 429") ||
    lower.includes("429:")
  );
}

function truncateErrorDetail(message: string): string {
  const maxChars = 600;
  return message.length > maxChars ? `${message.slice(0, maxChars)}…` : message;
}

function composeProviderErrorMessage(
  base: string,
  code: string | null,
  rawDetail: string | null,
): string {
  let message = base.trim();
  if (code && !message.toLowerCase().includes(code.toLowerCase())) {
    message = `${message} (code ${code})`;
  }
  if (rawDetail && rawDetail.trim() && rawDetail.trim() !== base.trim()) {
    message = `${message}: ${rawDetail.trim()}`;
  }
  return truncateErrorDetail(message);
}

function messageFromErrorLike(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!isRecord(value)) return null;
  const message = stringField(value, "message") ?? stringField(value, "errorMessage");
  const code = codeField(value, "code");
  const rawDetail = providerRawDetailFromErrorLike(value);
  const hasProviderSignal =
    (message ? textMentionsProviderRateLimitError(message) : false) ||
    code === "429" ||
    (rawDetail ? textMentionsProviderRateLimitError(rawDetail) : false);

  if (message) {
    return hasProviderSignal ? composeProviderErrorMessage(message, code, rawDetail) : message;
  }
  if (!hasProviderSignal) return null;
  return composeProviderErrorMessage(
    code ? `Provider error ${code}` : "Provider error",
    null,
    rawDetail,
  );
}

function piRpcResponseErrorMessage(payload: PiRpcResponsePayload): string {
  return (
    messageFromErrorLike(payload.error) ??
    stringField(payload.data, "message") ??
    stringField(payload.data, "errorMessage") ??
    messageFromErrorLike(isRecord(payload.data) ? payload.data.error : null) ??
    "RPC command failed"
  );
}

function messageLooksLikeTerminalProviderError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("codex error") ||
    lower.includes("websocket error") ||
    lower.includes("usage limit") ||
    lower.includes("insufficient balance") ||
    lower.includes("invalid prompt") ||
    lower.includes("usage policy") ||
    lower.includes("servers are currently overloaded") ||
    lower.includes("retry failed after") ||
    textMentionsProviderRateLimitError(message)
  );
}

export function isTerminalPiRpcResponseFailure(payload: PiRpcResponsePayload): boolean {
  if (payload.success !== false) return false;
  if (payload.command === "prompt") return true;
  return messageLooksLikeTerminalProviderError(piRpcResponseErrorMessage(payload));
}

function normalizeRpcCommands(
  commands: Array<{ name: string; description?: string; source?: string }> | undefined,
): CommandEntry[] {
  return (commands ?? []).map((x) => ({
    name: x.name,
    description: x.description ?? "",
    source: x.source ?? "",
  }));
}

function formatModelLabel(
  model: { provider?: string; id?: string; modelId?: string } | null | undefined,
) {
  if (!model?.provider) return null;
  const modelId = model.id ?? model.modelId;
  return modelId ? `${model.provider}/${modelId}` : null;
}

export function handlePiRpcResponse({
  payload,
  sessionId,
  dispatch,
  setters,
  setRpcCommands,
}: {
  payload: PiRpcResponsePayload;
  sessionId: string;
  dispatch: AppDispatch;
  setters: PiRpcEventSetters;
  setRpcCommands: SetRpcCommands;
}): void {
  const { command, data } = payload;

  if (payload.success === false) {
    const message = piRpcResponseErrorMessage(payload);
    if (isTerminalPiRpcResponseFailure(payload)) {
      dispatch(sessionError({ sessionId, message }));
    } else {
      dispatch(statusReceived({ sessionId, status: `${command}: ${message}` }));
    }
    return;
  }

  if (command === "get_state") {
    const state = data as {
      model?: { provider?: string; id?: string; modelId?: string } | null;
      tokensUsed?: number;
      contextWindow?: number;
      cost?: number;
      messageCount?: number;
      sessionName?: string;
      sessionFile?: unknown;
      isStreaming?: boolean;
      isCompacting?: boolean;
      pendingMessageCount?: number;
    };
    // Pi owns this reference, including absence for an ephemeral/new session.
    // Preserve literal path characters; recording metadata is not an access check.
    dispatch(
      sessionPathUpdated({
        sessionId,
        sessionPath:
          typeof state?.sessionFile === "string" && state.sessionFile.trim()
            ? state.sessionFile
            : null,
      }),
    );
    const modelLabel = formatModelLabel(state?.model);
    if (modelLabel) {
      setters.setCurrentModel(modelLabel);
      setters.refreshThinkingCapabilities?.(modelLabel);
    }
    if (typeof state?.cost === "number") setters.setSessionCost(state.cost);
    if (typeof state?.messageCount === "number") setters.setTurnCount(state.messageCount);
    const used = state?.tokensUsed ?? 0;
    const ctx = state?.contextWindow ?? 0;
    setters.setContextPct(ctx > 0 ? Math.round((used / ctx) * 100) : 0);
    setters.setConfirmedSessionName(confirmedPiSessionName(state));
    if (state?.isStreaming || state?.isCompacting || (state?.pendingMessageCount ?? 0) > 0) {
      dispatch(
        statusReceived({
          sessionId,
          status: state.isCompacting
            ? "Pi is compacting"
            : `Pi is still active${state.pendingMessageCount ? ` · ${state.pendingMessageCount} pending` : ""}`,
          running: true,
        }),
      );
    }
    return;
  }

  if (command === "set_model" || command === "cycle_model") {
    const modelLabel = formatModelLabel(data as { provider?: string; id?: string } | null);
    if (modelLabel) {
      setters.setCurrentModel(modelLabel);
      setters.refreshThinkingCapabilities?.(modelLabel);
    }
    return;
  }

  if (command === "get_available_models") {
    const models = data as { models?: AvailableModel[] };
    if (models?.models) setters.setAvailableModels(models.models);
    return;
  }

  if (command === "get_commands") {
    const commands = data as {
      commands?: Array<{ name: string; description?: string; source?: string }>;
    };
    setRpcCommands(normalizeRpcCommands(commands?.commands));
    return;
  }

  if (command === "list_sessions") {
    const sessions = data as {
      sessions?: PiResumeSessionSummary[];
    };
    if (sessions?.sessions) setters.setResumeSessions(sessions.sessions);
    return;
  }

  if (command === "set_session_name") {
    refreshPiRpcSessionSnapshot(sessionId);
    return;
  }

  if (
    command === "resume_session" ||
    command === "switch_session" ||
    command === "new_session" ||
    command === "clone" ||
    command === "fork"
  ) {
    if (command === "new_session" || command === "clone" || command === "fork") {
      dispatch(clearActivity(sessionId));
    }
    setters.prepareSessionNameChange();
    dispatch(turnIdle(sessionId));
    setters.setInputText("");
    setters.inputRef.current?.focus();
    refreshPiRpcSessionSnapshot(sessionId);
    return;
  }

  if (command === "get_session_stats") {
    const stats = data as {
      tokens?: { input?: number; output?: number; total?: number };
      cost?: number;
      contextUsage?: { tokens?: number; contextWindow?: number; percent?: number };
      assistantMessages?: number;
    };
    if (typeof stats?.cost === "number") setters.setSessionCost(stats.cost);
    setters.setContextPct(stats?.contextUsage?.percent ?? 0);
    if (typeof stats?.assistantMessages === "number") {
      setters.setTurnCount(stats.assistantMessages);
    }
    return;
  }

  if (command === "get_settings") {
    const settings = data as { settings?: Record<string, unknown> };
    if (settings?.settings) {
      setters.setSettingsData(settings.settings);
      setters.setCurrentThinkingLevel(normalizeThinkingLevel(settings.settings.thinkingLevel));
    }
    return;
  }

  if (command === "set_setting") {
    const setting = data as { key?: string; value?: unknown };
    if (setting?.key) {
      setters.setSettingsData((prev) => (prev ? { ...prev, [setting.key!]: setting.value } : null));
      if (setting.key === "thinkingLevel") {
        setters.setCurrentThinkingLevel(normalizeThinkingLevel(setting.value));
      }
      refreshPiRpcCommands(sessionId);
    }
    return;
  }

  if (command === "get_session_tree") {
    const tree = data as { entries?: TreeEntry[] };
    if (tree?.entries) setters.setTreeEntries(tree.entries);
    return;
  }

  if (command === "compact") {
    setters.setIsCompacting(false);
    setters.setCompactionLabel(null);
    refreshPiRpcSessionSnapshot(sessionId);
    return;
  }
}
