import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import { confirmedPiSessionName } from "../../../lib/piSessionName";
import {
  normalizeContextWindow,
  normalizeContextPct,
  normalizeSessionUsage,
  normalizeSessionCompactionCount,
  normalizeSessionUserMessageCount,
} from "../../../shared/piSessionStatus";
import { normalizeThinkingLevel } from "../../../shared/piThinkingLevel";
import type {
  AvailableModel,
  PiResumeSessionSummary,
  PiRpcResponsePayload,
  TreeEntry,
} from "../../../types/piRpc";
import type { SessionEventContext, SessionRoutingState } from "./contracts";

function usageIdentity(data: unknown) {
  const fields = isRecord(data) ? data : {};
  const literal = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  return { id: literal(fields.sessionId), path: literal(fields.sessionFile) };
}

/** Update correlation only; percentage remains solely in the session Redux owner. */
function updateResponseIdentity(
  data: unknown,
  state: SessionRoutingState,
  present: SessionEventContext["present"],
): boolean {
  if (!isRecord(data) || !("sessionId" in data || "sessionFile" in data)) return false;
  const previous = state.usageIdentity;
  const next = usageIdentity(data);
  // Partial metadata does not revoke a previously confirmed identity component.
  if (!("sessionId" in data) && previous?.path === next.path) next.id = previous.id;
  if (!("sessionFile" in data) && previous?.id === next.id) next.path = previous.path;
  state.contextIdentityPending = false;
  // First identity/path discovery is not replacement of the same live session.
  if (
    (previous?.id && next.id && previous.id !== next.id) ||
    (previous?.path && "sessionFile" in data && previous.path !== next.path)
  ) {
    present({ kind: "contextPct", value: 0 });
  }
  state.usageIdentity = next;
  return previous?.id !== next.id || previous?.path !== next.path;
}

/** Correlation metadata only; Redux is the sole owner of usage totals. */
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
    const received = usageIdentity(data);
    const expected = state?.usageIdentity;
    if (
      expected &&
      ((received.id && expected.id && received.id !== expected.id) ||
        (received.path && expected.path && received.path !== expected.path))
    )
      return;
    if (command === "get_session_stats") clear();
    return;
  }
  if (["new_session", "switch_session", "resume_session", "fork", "clone"].includes(command)) {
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
  // Known foreign identity is a late reply, not a malformed current replacement.
  if (
    (received.id && expected.id && received.id !== expected.id) ||
    (received.path && expected.path && received.path !== expected.path)
  )
    return;
  const matches =
    Boolean(expected.id || expected.path) &&
    (!expected.id || received.id === expected.id) &&
    (!expected.path || received.path === expected.path);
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

/** IO ordering only; unavailable samples never mutate rendered validity. */
function contextReadFreshness(
  payload: PiRpcResponsePayload,
  state?: SessionRoutingState,
): { sample: boolean; identity: boolean } {
  const unrestricted = { sample: true, identity: true };
  const stale = { sample: false, identity: false };
  if (payload.command !== "get_state" && payload.command !== "get_session_stats")
    return unrestricted;
  const reads = state?.contextUsageReads;
  if (reads?.after === null || reads?.after === undefined) return unrestricted;
  const match =
    typeof payload.responseId === "string"
      ? /^context-usage-(\d+)$/.exec(payload.responseId)
      : null;
  const sequence = match ? Number(match[1]) : null;
  if (
    sequence === null ||
    !Number.isSafeInteger(sequence) ||
    sequence <= reads.after ||
    (payload.command === "get_state" && sequence <= reads.latestState)
  )
    return stale;
  const received = usageIdentity(payload.data);
  const expected = state?.usageIdentity;
  if (
    payload.command === "get_session_stats" &&
    expected &&
    ((received.id && expected.id && received.id !== expected.id) ||
      (received.path && expected.path && received.path !== expected.path))
  )
    return stale;
  if (payload.command === "get_state") reads.latestState = sequence;
  const sample = sequence > reads.latest;
  const data = payload.data as { contextUsage?: { percent?: unknown } } | null;
  const percent =
    payload.command === "get_session_stats"
      ? normalizeContextPct(data?.contextUsage?.percent)
      : contextPercentFromState(payload.data);
  // Unavailable reads retain usage; they cannot suppress an in-flight valid sample
  // from this same post-compaction epoch either.
  if (sample && payload.success !== false && percent !== null) reads.latest = sequence;
  return { sample, identity: true };
}

function publishStatsResponse(
  data: unknown,
  state: SessionRoutingState | undefined,
  present: SessionEventContext["present"],
  contextSampleFresh: boolean,
): void {
  const received = usageIdentity(data);
  const expected = state?.usageIdentity;
  if (
    state?.usageDisconnected ||
    (expected &&
      ((received.id && expected.id && received.id !== expected.id) ||
        (received.path && expected.path && received.path !== expected.path)))
  )
    return;
  const stats = data as {
    cost?: number;
    contextUsage?: { percent?: unknown };
    assistantMessages?: number;
  };
  if (typeof stats?.cost === "number") present({ kind: "sessionCost", value: stats.cost });
  const contextPct = normalizeContextPct(stats?.contextUsage?.percent);
  if (contextSampleFresh && contextPct !== null && !state?.contextIdentityPending)
    present({ kind: "contextPct", value: contextPct });
  if (typeof stats?.assistantMessages === "number")
    present({ kind: "turnCount", value: stats.assistantMessages });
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
  // Provider wording is not evidence that a metadata command owns the active run.
  return payload.success === false && payload.command === "prompt" && !runActive;
}

function normalizeRpcCommands(
  commands: Array<{ name: string; description?: string; source?: string }> | undefined,
): Array<{ name: string; description: string; source: string }> {
  return (commands ?? []).map((x) => ({
    name: x.name,
    description: x.description ?? "",
    source: x.source ?? "",
  }));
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

function contextPercentFromState(data: unknown): number | null {
  if (!isRecord(data)) return null;
  const used = normalizeContextPct(data.tokensUsed);
  const ctx = data.contextWindow;
  return used !== null && typeof ctx === "number" && Number.isFinite(ctx) && ctx > 0
    ? normalizeContextPct(Math.round((used / ctx) * 100))
    : null;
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
    messageCount?: number;
    sessionName?: string;
    sessionId?: unknown;
    sessionFile?: unknown;
    isStreaming?: boolean;
    isCompacting?: boolean;
    pendingMessageCount?: number;
  };
  // Pi owns this reference, including absence for an ephemeral/new session.
  // Preserve literal path characters; recording metadata is not an access check.
  if (isRecord(data) && "sessionFile" in data) {
    facts.sessionPathUpdated({
      sessionId,
      sessionPath:
        typeof state?.sessionFile === "string" && state.sessionFile.trim()
          ? state.sessionFile
          : null,
      ...(typeof state.sessionId === "string" && state.sessionId.trim()
        ? { savedSessionId: state.sessionId }
        : {}),
    });
  }
  publishCurrentModel(state?.model, present);
  if (typeof state?.thinkingLevel === "string") {
    present({ kind: "currentThinkingLevel", value: normalizeThinkingLevel(state.thinkingLevel) });
  }
  if (typeof state?.cost === "number") present({ kind: "sessionCost", value: state.cost });
  if (typeof state?.messageCount === "number")
    present({ kind: "turnCount", value: state.messageCount });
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

/** A refused queued prompt or failed clear leaves no queue claim behind. */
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
  // Late successful snapshots cannot revive facts for a disconnected identity.
  if (state?.usageDisconnected && payload.success !== false) return;
  const freshness = contextReadFreshness(payload, state);
  // A stale state reply must not replace identity (and indirectly reset usage).
  // Stats totals/cost/count and command diagnostics retain their independent owners.
  if (command === "get_state" && payload.success !== false && !freshness.identity) return;
  projectSessionUsageResponse(payload, state, present);
  // The workflow reconciles only the originating compact request. Uncorrelated
  // responses cannot clear a newer episode or duplicate its event outcome.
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
    return; // Acceptance is neither run/queue authority nor settlement.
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
    // set_model returns the model, not the effective clamped thinking value.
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

  if (command === "get_available_models") {
    const models = data as { models?: AvailableModel[] };
    if (models?.models) present({ kind: "availableModels", value: models.models });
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
    command === "clone" ||
    command === "fork"
  ) {
    if (isRecord(data) && data.cancelled === true) return;
    if (command === "new_session" || command === "clone" || command === "fork") {
      facts.clearActivity(sessionId);
    } else {
      // Even same-path Resume invalidates pending reads from the preceding
      // native identity-command epoch; new history must be recomputed.
      facts.sessionIdentityChanged(sessionId);
    }
    present({ kind: "currentModel", value: null, contextWindow: null });
    present({ kind: "sessionNameChanging" });
    facts.turnIdle(sessionId);
    present({ kind: "inputText", value: "" });
    present({ kind: "focusInput" });
    effects.refreshSnapshot(sessionId);
    return;
  }

  if (command === "get_session_stats") {
    publishStatsResponse(data, state, present, freshness.sample);
    return;
  }

  if (command === "get_settings") {
    const settings = data as { settings?: Record<string, unknown> };
    if (settings?.settings) {
      present({ kind: "settings", value: settings.settings });
      // Global startup defaults are not this session's effective runtime value.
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
