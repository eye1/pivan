import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import { confirmedPiSessionName } from "../../../lib/piSessionName";
import {
  normalizeContextWindow,
  normalizeContextPct,
  normalizeSessionUsage,
  normalizeSessionCompactionCount,
  normalizeSessionUserMessageCount,
} from "../../../shared/piSessionStatus";
import { sessionPathFact } from "../../../shared/piSessionIdentity";
import { normalizeThinkingLevel } from "../../../shared/piThinkingLevel";
import type {
  AvailableModel,
  PiResumeSessionSummary,
  PiRpcResponsePayload,
  TreeEntry,
} from "../../../types/piRpc";
import {
  contextPercentFromState,
  contextReadFreshness,
  contextReadSequence,
  isForeignUsageIdentity,
  matchesUsageIdentity,
  usageIdentity,
} from "../domain/responseValidity";
import type { SessionEventContext, SessionRoutingState } from "./contracts";

function updateResponseIdentity(
  data: unknown,
  state: SessionRoutingState,
  present: SessionEventContext["present"],
): boolean {
  if (!isRecord(data) || !("sessionId" in data || "sessionFile" in data)) return false;
  const previous = state.usageIdentity;
  const next = usageIdentity(data);
  if (!("sessionId" in data) && previous?.path === next.path) next.id = previous.id;
  if (!("sessionFile" in data) && previous?.id === next.id) next.path = previous.path;
  state.contextIdentityPending = false;
  if (
    (previous?.id && next.id && previous.id !== next.id) ||
    (previous?.path && "sessionFile" in data && previous.path !== next.path)
  ) {
    present({ kind: "contextPct", value: 0 });
    present({ kind: "turnCount", value: 0 });
  }
  state.usageIdentity = next;
  return previous?.id !== next.id || previous?.path !== next.path;
}

function projectSessionUsageResponse(
  payload: PiRpcResponsePayload,
  state: SessionRoutingState | undefined,
  present: SessionEventContext["present"],
): void {
  const { command, data } = payload;
  const clear = () => {
    present({ kind: "sessionUsage", value: null });
    present({ kind: "sessionCompactionCount", value: null });
    present({ kind: "sessionUserMessageCount", value: null });
  };
  if (payload.success === false) {
    if (isForeignUsageIdentity(usageIdentity(data), state?.usageIdentity)) return;
    if (command === "get_session_stats") clear();
    return;
  }
  if (["new_session", "switch_session", "resume_session", "fork", "clone"].includes(command)) {
    if ((command === "fork" || command === "clone") && isRecord(data) && data.cancelled === true)
      return;
    if (state) {
      state.usageIdentity = null;
      state.contextIdentityPending = true;
    }
    present({ kind: "contextPct", value: 0 });
    clear();
    return;
  }
  if (!state || state.usageDisconnected) return;
  if (command === "get_state") {
    if (updateResponseIdentity(data, state, present)) clear();
    return;
  }
  if (command !== "get_session_stats" || !state.usageIdentity) return;
  const received = usageIdentity(data);
  const expected = state.usageIdentity;
  if (isForeignUsageIdentity(received, expected)) return;
  const matches = matchesUsageIdentity(received, expected);
  present({
    kind: "sessionUsage",
    sessionPath: expected.path,
    value: matches && isRecord(data) ? normalizeSessionUsage(data.tokens) : null,
  });
  present({
    kind: "sessionCompactionCount",
    sessionPath: expected.path,
    value:
      matches && isRecord(data)
        ? normalizeSessionCompactionCount(data.sessionCompactionCount)
        : null,
  });
  present({
    kind: "sessionUserMessageCount",
    sessionPath: expected.path,
    value:
      matches && isRecord(data)
        ? normalizeSessionUserMessageCount(data.sessionUserMessageCount)
        : null,
  });
}

function publishStatsResponse(
  { data, responseId }: PiRpcResponsePayload,
  state: SessionRoutingState | undefined,
  present: SessionEventContext["present"],
  contextSampleFresh: boolean,
): void {
  const received = usageIdentity(data);
  if (state?.usageDisconnected || isForeignUsageIdentity(received, state?.usageIdentity)) return;
  const stats = data as {
    cost?: number;
    contextUsage?: { percent?: unknown };
    assistantMessages?: number;
  };
  if (typeof stats?.cost === "number") present({ kind: "sessionCost", value: stats.cost });
  const contextPct = normalizeContextPct(stats?.contextUsage?.percent);
  if (contextSampleFresh && contextPct !== null && !state?.contextIdentityPending)
    present({ kind: "contextPct", value: contextPct });
  const count = stats?.assistantMessages;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return;
  if (state && state.turnCountAfter !== null) {
    const sequence = contextReadSequence(responseId);
    if (
      sequence !== null
        ? sequence <= state.turnCountAfter
        : !state.usageIdentity || !matchesUsageIdentity(received, state.usageIdentity)
    )
      return;
  }
  present({ kind: "turnCount", value: count });
}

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
    return sanitizePiDiagnostic(
      hasProviderSignal ? composeProviderErrorMessage(message, code, rawDetail) : message,
    );
  }
  if (!hasProviderSignal && !code) return "Pi reported a failure without details";
  return composeProviderErrorMessage(
    code ? `Provider error ${code}` : "Provider error",
    null,
    rawDetail,
  );
}

export function piRpcResponseErrorMessage(payload: PiRpcResponsePayload): string {
  return sanitizePiDiagnostic(
    messageFromErrorLike(payload.error) ??
      stringField(payload.data, "message") ??
      stringField(payload.data, "errorMessage") ??
      messageFromErrorLike(isRecord(payload.data) ? payload.data.error : null) ??
      "RPC command failed",
  );
}

export function isTerminalPiRpcResponseFailure(
  payload: PiRpcResponsePayload,
  runActive = false,
): boolean {
  return payload.success === false && payload.command === "prompt" && !runActive;
}

function normalizeRpcCommands(
  commands: Array<{ name: string; description?: string; source?: string }> | undefined,
): Array<{ name: string; description: string; source: string }> {
  return (commands ?? [])
    .filter((command) => command.name !== "pivan-reload-models")
    .map((x) => ({ name: x.name, description: x.description ?? "", source: x.source ?? "" }));
}

function handleModelChoicesResponse(
  payload: PiRpcResponsePayload,
  present: SessionEventContext["present"],
): boolean {
  if (payload.command === "pivan_reload_models") return true;
  if (payload.command !== "get_available_models") return false;
  if (payload.responseId != null) return true;
  if (payload.success === false) return false;
  const data = payload.data as { models?: AvailableModel[] } | null;
  if (data?.models) present({ kind: "availableModels", value: data.models });
  return true;
}

function publishCurrentModel(model: unknown, present: SessionEventContext["present"]): void {
  const provider = stringField(model, "provider");
  const modelId = stringField(model, "id") ?? stringField(model, "modelId");
  const modelLabel = provider && modelId ? `${provider}/${modelId}` : null;
  present({
    kind: "currentModel",
    value: modelLabel,
    contextWindow:
      modelLabel && isRecord(model) ? normalizeContextWindow(model.contextWindow) : null,
  });
  if (modelLabel) present({ kind: "thinkingCapabilitiesRequested", value: modelLabel });
}

function publishStateResponse(
  data: unknown,
  sessionId: string,
  facts: SessionEventContext["facts"],
  present: SessionEventContext["present"],
  contextSampleFresh: boolean,
): void {
  const state = data as {
    model?: { provider?: string; id?: string; modelId?: string; contextWindow?: unknown } | null;
    thinkingLevel?: unknown;
    tokensUsed?: unknown;
    contextWindow?: unknown;
    cost?: number;
    sessionName?: string;
    isStreaming?: boolean;
    isCompacting?: boolean;
    pendingMessageCount?: number;
  };
  const path = sessionPathFact(data);
  if (path) facts.sessionPathUpdated({ sessionId, ...path });
  publishCurrentModel(state?.model, present);
  if (typeof state?.thinkingLevel === "string") {
    present({ kind: "currentThinkingLevel", value: normalizeThinkingLevel(state.thinkingLevel) });
  }
  if (typeof state?.cost === "number") present({ kind: "sessionCost", value: state.cost });
  const contextPct = contextPercentFromState(data);
  if (contextSampleFresh && contextPct !== null) present({ kind: "contextPct", value: contextPct });
  present({ kind: "confirmedSessionName", value: confirmedPiSessionName(state) });
  if (state?.isStreaming || state?.isCompacting || (state?.pendingMessageCount ?? 0) > 0) {
    facts.statusReceived({
      sessionId,
      status: state.isCompacting
        ? "Pi is compacting"
        : `Pi is still active${state.pendingMessageCount ? ` · ${state.pendingMessageCount} pending` : ""}`,
      running: true,
    });
  }
}

function publishInputDisposition(
  payload: PiRpcResponsePayload,
  sessionId: string,
  facts: SessionEventContext["facts"],
) {
  const disposition = isRecord(payload.data) ? payload.data.disposition : undefined;
  if (
    payload.command === "prompt" &&
    payload.success === true &&
    typeof payload.responseId === "string" &&
    payload.responseId.length > 0 &&
    (disposition === "handled" || disposition === "queued" || disposition === "started")
  ) {
    facts.inputDispositionReceived({ sessionId, requestId: payload.responseId, disposition });
  }
}

function textList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

function releaseQueueClaim(
  payload: PiRpcResponsePayload,
  sessionId: string,
  facts: SessionEventContext["facts"],
) {
  const requestId = payload.responseId;
  if (typeof requestId !== "string" || requestId.length === 0) return;
  if (payload.command === "prompt") facts.queuedInputRejected({ sessionId, requestId });
  if (payload.command === "clear_queue") facts.queueClearFailed({ sessionId, requestId });
}

function publishInputResponse(
  payload: PiRpcResponsePayload,
  sessionId: string,
  facts: SessionEventContext["facts"],
) {
  if (payload.command === "clear_queue") publishQueueCleared(payload, sessionId, facts);
  else publishInputDisposition(payload, sessionId, facts);
}

function publishQueueCleared(
  payload: PiRpcResponsePayload,
  sessionId: string,
  facts: SessionEventContext["facts"],
) {
  if (typeof payload.responseId !== "string" || payload.responseId.length === 0) return;
  const data = isRecord(payload.data) ? payload.data : {};
  facts.queueCleared({
    sessionId,
    requestId: payload.responseId,
    steering: textList(data.steering),
    followUp: textList(data.followUp),
  });
}

function recordContextRead(payload: PiRpcResponsePayload, state?: SessionRoutingState) {
  const reads = state?.contextUsageReads;
  const freshness = contextReadFreshness(payload, reads, state?.usageIdentity);
  if (reads && freshness.latest !== undefined) reads.latest = freshness.latest;
  if (reads && freshness.latestState !== undefined) reads.latestState = freshness.latestState;
  return freshness;
}

export function handlePiRpcResponse({
  payload,
  sessionId,
  facts,
  present,
  effects,
  runActive = false,
  state,
}: {
  payload: PiRpcResponsePayload;
  sessionId: string;
  facts: SessionEventContext["facts"];
  present: SessionEventContext["present"];
  effects: Pick<SessionEventContext["effects"], "refreshSnapshot" | "refreshCommands">;
  runActive?: boolean;
  state?: SessionRoutingState;
}): void {
  const { command, data } = payload;
  if (state?.usageDisconnected && payload.success !== false) return;
  if (handleModelChoicesResponse(payload, present)) return;
  const freshness = recordContextRead(payload, state);
  const copied = command === "clone" || command === "fork";
  if (command === "get_state" && payload.success !== false && !freshness.identity) return;
  projectSessionUsageResponse(payload, state, present);
  if (command === "compact") return;

  if (payload.success === false) {
    const message = piRpcResponseErrorMessage(payload);
    releaseQueueClaim(payload, sessionId, facts);
    if (isTerminalPiRpcResponseFailure(payload, runActive)) {
      facts.sessionError({ sessionId, message });
    } else {
      facts.sessionDiagnostic({ sessionId, message: `${command}: ${message}` });
    }
    return;
  }

  if (["prompt", "steer", "follow_up", "clear_queue"].includes(command)) {
    publishInputResponse(payload, sessionId, facts);
    return;
  }

  if (command === "get_state") {
    publishStateResponse(data, sessionId, facts, present, freshness.sample);
    return;
  }

  if (command === "set_model" || command === "cycle_model") {
    const model = command === "cycle_model" && isRecord(data) ? data.model : data;
    publishCurrentModel(model, present);
    if (command === "cycle_model" && isRecord(data) && typeof data.thinkingLevel === "string") {
      present({ kind: "currentThinkingLevel", value: normalizeThinkingLevel(data.thinkingLevel) });
    }
    effects.refreshSnapshot(sessionId);
    return;
  }

  if (command === "set_thinking_level" || command === "cycle_thinking_level") {
    if (command === "cycle_thinking_level" && isRecord(data) && typeof data.level === "string") {
      present({ kind: "currentThinkingLevel", value: normalizeThinkingLevel(data.level) });
    }
    effects.refreshSnapshot(sessionId);
    return;
  }

  if (command === "get_commands") {
    const commands = data as {
      commands?: Array<{ name: string; description?: string; source?: string }>;
    };
    present({ kind: "rpcCommands", value: normalizeRpcCommands(commands?.commands) });
    return;
  }

  if (command === "list_sessions") {
    const sessions = data as {
      sessions?: PiResumeSessionSummary[];
    };
    if (sessions?.sessions) present({ kind: "resumeSessions", value: sessions.sessions });
    return;
  }

  if (command === "set_session_name") {
    effects.refreshSnapshot(sessionId);
    return;
  }

  if (
    command === "resume_session" ||
    command === "switch_session" ||
    command === "new_session" ||
    copied
  ) {
    if (isRecord(data) && data.cancelled === true) return;
    if (command === "new_session" || copied) {
      facts.clearActivity(sessionId);
    } else {
      facts.sessionIdentityChanged(sessionId);
    }
    present({ kind: "currentModel", value: null, contextWindow: null });
    present({ kind: "sessionNameChanging" });
    facts.turnIdle(sessionId);
    present({ kind: "inputText", value: "" });
    present({ kind: "focusInput" });
    present({ kind: "turnCount", value: 0 });
    const boundary = effects.refreshSnapshot(sessionId);
    if (state) state.turnCountAfter = boundary;
    return;
  }

  if (command === "get_session_stats") {
    publishStatsResponse(payload, state, present, freshness.sample);
    return;
  }

  if (command === "get_settings") {
    const settings = data as { settings?: Record<string, unknown> };
    if (settings?.settings) {
      present({ kind: "settings", value: settings.settings });
    }
    return;
  }

  if (command === "set_setting") {
    const setting = data as { key?: string; value?: unknown };
    if (setting?.key) {
      present({ kind: "settingChanged", key: setting.key, value: setting.value });
      if (setting.key === "thinkingLevel") {
        effects.refreshSnapshot(sessionId);
      }
      effects.refreshCommands(sessionId);
    }
    return;
  }

  if (command === "get_session_tree") {
    const tree = data as { entries?: TreeEntry[] };
    if (tree?.entries) present({ kind: "treeEntries", value: tree.entries });
    return;
  }
}
