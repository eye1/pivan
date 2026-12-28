import { invoke, listen, type UnlistenFn } from "./nativeTransport";
import type { TaskSessionDetails } from "../shared/kanban";
import type { PiRpcActivityHydrateRef, PiRpcHydratableActivityEntry } from "../shared/piActivity";
import type {
  AvailableModel,
  AvailableThinkingLevelsResponse,
  PiResumeSessionSummary,
  PiResumeEpicFilter,
  PiRpcResponsePayload,
} from "../types/piRpc";
import { normalizePiThinkingLevels } from "../lib/piThinkingCapabilities";
import { invalidatePiSessionMutation, serializeSessionMutation } from "./piRpcMutations";
import { decodePiRpcPreSpawnRejection } from "../shared/piRpcStartup";

export type PiDutySession = { on: boolean; stopped: boolean };

export function piRpcDutySession(sessionId: string) {
  return invoke<PiDutySession | null>("pi_rpc_duty_session", { sessionId });
}

export function listenPiDutySession(sessionId: string, onChange: () => void) {
  return listen<string>("pi-rpc:duty-session-changed", ({ payload }) => {
    if (payload === sessionId) onChange();
  });
}

export type PiRpcShellContext = {
  templateRepairRoot?: string;
  taskPath?: string | null;
  epicId?: string | null;
  epicPath?: string | null;
  repoName?: string | null;
  repoPath?: string | null;
};

export type PiRpcTempImageAttachment = {
  id: string;
  name: string | null;
  mimeType: string;
  byteSize: number;
  tempPath: string;
};

export type PiRpcCreateTempImageAttachmentRequest = {
  name?: string | null;
  mimeType: string;
  dataBase64: string;
};

export type PiRpcImageAttachmentRef = {
  tempPath: string;
  mimeType: string;
};

export function piRpcStartSession(
  sessionId: string,
  sessionPrompt?: string,
  options?: {
    displayType?: import("../shared/piSessionIdentity").PiSessionDisplayType;
    creatorEpicId?: string;
    sessionPath?: string | null;
    freshConversation?: boolean;
    taskGuidanceRole?: "guided-create" | "task-worker";
    sessionContext?: PiRpcShellContext | null;
    successorRequestId?: string;
    repairStartKey?: string;
    taskStartClaim?: { sessionId: string; requestId: string };
    creatorClaim?: { sessionId: string; requestId: string };
    dutyEpicId?: string;
    holdForModel?: boolean;
  },
): Promise<number> {
  return invoke<number>("pi_rpc_start_session", {
    sessionId,
    sessionPrompt: sessionPrompt ?? null,
    sessionPath: options?.sessionPath ?? null,
    sessionContext: options?.sessionContext ?? null,
    ...(options?.displayType ? { displayType: options.displayType } : {}),
    ...(options?.creatorEpicId ? { creatorEpicId: options.creatorEpicId } : {}),
    ...(options?.freshConversation ? { freshConversation: true } : {}),
    ...(options?.taskGuidanceRole ? { taskGuidanceRole: options.taskGuidanceRole } : {}),
    ...(options?.successorRequestId ||
    options?.taskStartClaim ||
    options?.creatorClaim ||
    options?.repairStartKey ||
    options?.dutyEpicId ||
    options?.holdForModel
      ? {
          startAuthority: {
            successorRequestId: options.successorRequestId,
            repairStartKey: options.repairStartKey,
            taskStartClaim: options.taskStartClaim,
            creatorClaim: options.creatorClaim,
            dutyEpicId: options.dutyEpicId,
            ...(options.holdForModel ? { holdForModel: true } : {}),
          },
        }
      : {}),
  }).catch((error: unknown) => {
    throw decodePiRpcPreSpawnRejection(error, sessionId) ?? error;
  });
}

export function piRpcReleaseLaunchModelHold(sessionId: string): Promise<void> {
  return invoke<void>("pi_rpc_release_launch_model_hold", { sessionId });
}

export function piRpcUpdateSessionShellContext(
  sessionId: string,
  sessionContext?: PiRpcShellContext | null,
): Promise<void> {
  return invoke<void>("pi_rpc_update_session_shell_context", {
    sessionId,
    sessionContext: sessionContext ?? null,
  });
}

export function readTaskSessions(taskPath: string) {
  return invoke<TaskSessionDetails>("read_task_sessions", { taskPath });
}

export function piRpcBuildKanbanSessionPath(
  taskPath: string,
  runId: string,
  attempt: number,
): Promise<string> {
  return invoke<string>("pi_rpc_build_kanban_session_path", { taskPath, runId, attempt });
}

import {
  validatedPiConfigSnapshot,
  type PiConfigSnapshot,
  type PiConfigControlKey,
} from "../shared/piConfigControls";

export interface PiModelChoicesSnapshot {
  models: AvailableModel[];
  claudeCodeError?: string | null;
  error?: string | null;
}

export function piRpcGetAvailableModelsSnapshot(preparation?: {
  id: string;
  source: "general" | "claude-code";
  cancel?: boolean;
}): Promise<PiModelChoicesSnapshot> {
  return invoke<PiModelChoicesSnapshot>(
    "pi_rpc_get_available_models_snapshot",
    ...(preparation ? [{ preparation }] : []),
  );
}

export function piRpcGetSettingsSnapshot(): Promise<{ settings: Record<string, unknown> }> {
  return invoke<{ settings: Record<string, unknown> }>("pi_rpc_get_settings_snapshot");
}

export function piRpcGetConfigControls(): Promise<PiConfigSnapshot> {
  return piRpcGetSettingsSnapshot().then(validatedPiConfigSnapshot);
}

export function piRpcSetConfigControl(
  key: PiConfigControlKey,
  value: boolean,
): Promise<PiConfigSnapshot> {
  return invoke<unknown>("pi_rpc_set_config_control", { key, value }).then(
    validatedPiConfigSnapshot,
  );
}

export interface PiResumePickerRequest {
  workspaceRoot?: string;
  epicFilter?: PiResumeEpicFilter;
  scope: string;
  generation: number;
  cursor?: string;
  cancel?: boolean;
}

export interface PiResumePickerPage {
  sessions: PiResumeSessionSummary[];
  nextCursor?: string | null;
  offset?: number;
}

export function piRpcListSessionsSnapshot(
  query?: string,
  picker?: PiResumePickerRequest,
): Promise<PiResumePickerPage> {
  if (picker) return invoke<PiResumePickerPage>("pi_rpc_list_sessions_snapshot", { query, picker });
  return query === undefined
    ? invoke<{ sessions: PiResumeSessionSummary[] }>("pi_rpc_list_sessions_snapshot")
    : invoke<{ sessions: PiResumeSessionSummary[] }>("pi_rpc_list_sessions_snapshot", { query });
}

export function piRpcCreateTempImageAttachment(
  attachment: PiRpcCreateTempImageAttachmentRequest,
): Promise<PiRpcTempImageAttachment> {
  return invoke<PiRpcTempImageAttachment>("pi_rpc_create_temp_image_attachment", attachment);
}

export function piRpcDeleteTempImageAttachment(tempPath: string): Promise<boolean> {
  return invoke<boolean>("pi_rpc_delete_temp_image_attachment", { tempPath });
}

export function piRpcPrepareGuidedImages(
  sessionId: string,
  images: readonly PiRpcImageAttachmentRef[],
): Promise<PiRpcTempImageAttachment[]> {
  return invoke<PiRpcTempImageAttachment[]>("pi_rpc_prepare_guided_images", { sessionId, images });
}

export type PiRpcStreamingBehavior = "steer" | "followUp";

export function piRpcSendInput(
  sessionId: string,
  message: string,
  images?: readonly PiRpcImageAttachmentRef[],
  operatorInput = false,
  requestId?: string,
  streamingBehavior?: PiRpcStreamingBehavior,
  attachmentIds?: readonly string[],
  likedExcerpts?: readonly string[],
): Promise<void> {
  const likes = likedExcerpts?.length ? { likedExcerpts } : {};
  const input = {
    ...likes,
    sessionId,
    message,
    images: images?.length ? images : null,
    requestId,
    streamingBehavior,
  };
  if (attachmentIds?.length) {
    if (!operatorInput)
      return Promise.reject(new Error("Dropped attachments require explicit operator submission"));
    return invoke<void>("pi_rpc_send_attached_input", { input: { ...input, attachmentIds } });
  }
  return invoke<void>("pi_rpc_send_input", {
    sessionId,
    message,
    images: input.images,
    ...(operatorInput ? { operatorInput: true } : {}),
    ...(requestId ? { requestId } : {}),
    ...(streamingBehavior ? { streamingBehavior } : {}),
    ...likes,
  });
}

export function piRpcSendAnswer(
  sessionId: string,
  questionId: string,
  value: string,
): Promise<void> {
  return invoke<void>("pi_rpc_send_answer", { sessionId, questionId, value });
}

export function piRpcSendAbort(sessionId: string): Promise<void> {
  return invoke<void>("pi_rpc_send_abort", { sessionId });
}

function inspectRawRpcEnvelope(json: string): { type?: unknown; id?: unknown } | null {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function piRpcSendRaw(sessionId: string, json: string): Promise<void> {
  const command = inspectRawRpcEnvelope(json)?.type;
  if (["switch_session", "new_session", "fork", "clone"].includes(String(command))) {
    invalidatePiSessionMutation(sessionId);
    return serializeSessionMutation(sessionId, () =>
      invoke<void>("pi_rpc_send_raw", { sessionId, json }),
    );
  }
  return invoke<void>("pi_rpc_send_raw", { sessionId, json });
}

let pendingResponseWaits = 0;

export function getPiRpcPendingResponseWaitCount(): number {
  return pendingResponseWaits;
}

export async function piRpcSendRawAndWaitForResponsePayload(
  sessionId: string,
  json: string,
  expectedCommands: string[],
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<PiRpcResponsePayload> {
  signal?.throwIfAborted();
  const expected = new Set(expectedCommands);
  const expectedResponseId = inspectRawRpcEnvelope(json)?.id ?? null;
  let unlisten: UnlistenFn | null = null;

  pendingResponseWaits += 1;
  return new Promise<PiRpcResponsePayload>((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof globalThis.setTimeout> | null = null;
    const cleanup = () => {
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
    const finish = (payload?: PiRpcResponsePayload, error?: unknown) => {
      if (settled) return;
      settled = true;
      if (timeout) globalThis.clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      cleanup();
      if (error) reject(error);
      else if (payload) resolve(payload);
      else reject(new Error("Pi RPC response listener completed without a payload."));
    };

    const abort = () => finish(undefined, signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    timeout = globalThis.setTimeout(() => {
      finish(
        undefined,
        new Error(
          `Timed out waiting for Pi RPC response ${expectedCommands.join("/")} in session ${sessionId}`,
        ),
      );
    }, timeoutMs);

    listen<PiRpcResponsePayload>("pi-rpc:response", (event) => {
      const payload = event.payload;
      const responseIdMatches =
        expectedResponseId == null || Object.is(payload.responseId ?? null, expectedResponseId);
      if (payload.sessionId === sessionId && expected.has(payload.command) && responseIdMatches) {
        finish(payload);
      }
    })
      .then((removeListener) => {
        if (settled) {
          removeListener();
          return undefined;
        }
        unlisten = removeListener;
        return piRpcSendRaw(sessionId, json);
      })
      .catch((error: unknown) => finish(undefined, error));
  }).finally(() => {
    pendingResponseWaits -= 1;
  });
}

export async function piRpcSendRawAndWaitForResponse(
  sessionId: string,
  json: string,
  expectedCommands: string[],
  timeoutMs = 10_000,
): Promise<void> {
  const response = await piRpcSendRawAndWaitForResponsePayload(
    sessionId,
    json,
    expectedCommands,
    timeoutMs,
  );
  if (response.success === false) {
    const record =
      response.data && typeof response.data === "object"
        ? (response.data as Record<string, unknown>)
        : null;
    const candidate = record?.error ?? record?.errorMessage ?? record?.message;
    const detail = typeof candidate === "string" && candidate.trim() ? `: ${candidate.trim()}` : "";
    throw new Error(`Pi RPC rejected ${response.command}${detail}`);
  }
}

function makePiRpcRequestId(command: string): string {
  const cryptoApi = globalThis.crypto;
  const suffix =
    cryptoApi && "randomUUID" in cryptoApi
      ? cryptoApi.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `pivan-${command}-${suffix}`;
}

export async function piRpcReadSessionModels(
  sessionId: string,
  reload: boolean,
  signal: AbortSignal,
): Promise<AvailableModel[]> {
  if (reload) {
    const result = await piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ type: "pivan_reload_models", id: makePiRpcRequestId("reload-models") }),
      ["pivan_reload_models"],
      30_000,
      signal,
    );
    if (result.success !== true) throw new Error("Pi could not refresh model choices.");
  }
  const command = "get_available_models";
  const result = await piRpcSendRawAndWaitForResponsePayload(
    sessionId,
    JSON.stringify({ type: command, id: makePiRpcRequestId(command) }),
    [command],
    10_000,
    signal,
  );
  const data = result.data as { models?: AvailableModel[] } | null;
  if (result.success !== true || !Array.isArray(data?.models)) {
    throw new Error("Pi could not load model choices.");
  }
  return data.models;
}

export function piRpcSetSessionThinkingLevel(sessionId: string, level: string): Promise<void> {
  return piRpcSendRawAndWaitForResponse(
    sessionId,
    JSON.stringify({
      id: makePiRpcRequestId("set_thinking_level"),
      type: "set_thinking_level",
      level,
    }),
    ["set_thinking_level"],
  );
}

export async function piRpcGetAvailableThinkingLevels(
  sessionId: string,
  timeoutMs = 10_000,
): Promise<AvailableThinkingLevelsResponse> {
  const id = makePiRpcRequestId("get_available_thinking_levels");
  const response = await piRpcSendRawAndWaitForResponsePayload(
    sessionId,
    JSON.stringify({ id, type: "get_available_thinking_levels" }),
    ["get_available_thinking_levels"],
    timeoutMs,
  );
  if (response.success === false) {
    const detail =
      typeof response.error === "object" && response.error !== null && "message" in response.error
        ? `: ${String((response.error as { message?: unknown }).message ?? "")}`
        : "";
    throw new Error(`Pi RPC rejected get_available_thinking_levels${detail}`);
  }
  const record = response.data && typeof response.data === "object" ? response.data : null;
  const levels = normalizePiThinkingLevels((record as { levels?: unknown } | null)?.levels);
  if (!levels) throw new Error("Pi returned malformed available thinking levels.");
  return { levels: [...levels] };
}

export function piRpcResolveSessionPath(sessionPath?: string | null): Promise<string | null> {
  return invoke<string | null>("pi_rpc_resolve_session_path", {
    sessionPath: sessionPath ?? null,
  });
}

export function piRpcLoadSessionActivity(
  sessionPath: string,
  stopMessageId?: string,
): Promise<import("../shared/piActivity").PiSessionHistory> {
  return invoke<import("../shared/piActivity").PiSessionHistory>("pi_rpc_load_session_activity", {
    sessionPath,
    stopMessageId: stopMessageId ?? null,
  }).then(({ operatorEntries, ...history }) => ({
    ...history,
    entries: [...(operatorEntries ?? []), ...history.entries],
  }));
}

export function piRpcHydrateActivityEntry(
  hydrateRef: PiRpcActivityHydrateRef,
  originalType: string,
): Promise<{ sessionPath: string; entry: PiRpcHydratableActivityEntry }> {
  return invoke<{ sessionPath: string; entry: PiRpcHydratableActivityEntry }>(
    "pi_rpc_hydrate_activity_entry",
    { hydrateRef, originalType },
  );
}

export function piRpcCloseSession(sessionId: string): Promise<void> {
  invalidatePiSessionMutation(sessionId);
  return serializeSessionMutation(sessionId, () =>
    invoke<void>("pi_rpc_close_session", { sessionId }),
  );
}
