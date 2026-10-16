/** Actions whose payload is too large or sensitive — logged as metadata only. */
const payloadSerializers = new Map<string, (payload: unknown) => Record<string, unknown>>();

/** Register a payload serializer for action type prefixes. */
function registerPayloadSerializer(
  typePrefix: string,
  serializer: (payload: unknown) => Record<string, unknown>,
) {
  payloadSerializers.set(typePrefix, serializer);
}

// Built-in serializers — redact high-volume workspace directory payloads

registerPayloadSerializer("workspace/directoryLoaded", (payload: unknown) => {
  const p = payload as { path?: string; entries?: unknown[] } | undefined;
  return { path: p?.path ?? "?", entryCount: Array.isArray(p?.entries) ? p!.entries!.length : 0 };
});

// ── Tab content stripper helper ──

function stripTabContent(tab: Record<string, unknown>): Record<string, unknown> {
  const { content, savedContent, ...rest } = tab;
  return {
    ...rest,
    contentLen: (content as string)?.length ?? 0,
    savedContentLen: (savedContent as string)?.length ?? 0,
  };
}

// ── git/gitDiffLoaded — full original + modified file content ──

registerPayloadSerializer("git/gitDiffLoaded", (payload: unknown) => {
  const p = payload as { path?: string; original?: string | null; modified?: string | null };
  return {
    path: p.path ?? "?",
    originalLen: p.original?.length ?? 0,
    modifiedLen: p.modified?.length ?? 0,
  };
});

// ── tabs/tabOpened — full OpenTab with content ──

registerPayloadSerializer("tabs/tabOpened", (payload: unknown) =>
  stripTabContent(payload as Record<string, unknown>),
);

// ── tabs/tabContentSaved — full file content on save ──

registerPayloadSerializer("tabs/tabContentSaved", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string };
  return { tabId: p.tabId ?? "?", contentLen: p.content?.length ?? 0 };
});

// ── tabs/tabEditorSnapshotCaptured — full inactive-buffer content ──

registerPayloadSerializer("tabs/tabEditorSnapshotCaptured", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string; viewState?: unknown };
  return {
    tabId: p.tabId ?? "?",
    contentLen: p.content?.length ?? 0,
    hasViewState: Boolean(p.viewState),
  };
});

// ── tabs/tabsRefreshedFromDisk — array of full OpenTab objects ──

registerPayloadSerializer("tabs/tabsRefreshedFromDisk", (payload: unknown) => {
  const tabs = payload as Record<string, unknown>[];
  return {
    tabCount: tabs.length,
    tabs: tabs.map(stripTabContent),
  };
});

// ── Workspace summaries — full cockpit summary tree ──

function summarizeWorkspace(payload: unknown): Record<string, unknown> {
  // Superseded/no-op refresh thunks legitimately fulfill without a summary.
  const p = (payload ?? {}) as { root?: string; epics?: unknown[]; repos?: unknown[] };
  return {
    root: p.root ?? "?",
    epicCount: p.epics?.length ?? 0,
    repoCount: p.repos?.length ?? 0,
  };
}

registerPayloadSerializer("workspace/workspaceLoaded", summarizeWorkspace);
registerPayloadSerializer("workspace/summaryRefreshed", summarizeWorkspace);
// The thunk also returns the summary after dispatching summaryRefreshed.
registerPayloadSerializer("workspace/refreshSummary/fulfilled", summarizeWorkspace);

// ── tabs/tabContentLoaded — full file content on open/refresh ──

registerPayloadSerializer("tabs/tabContentLoaded", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string };
  return { tabId: p.tabId ?? "?", contentLen: p.content?.length ?? 0 };
});

// ── sessions/cockpitContentLoaded — full checklist + trace markdown ──

registerPayloadSerializer("sessions/cockpitContentLoaded", (payload: unknown) => {
  const p = payload as {
    sessionId?: number;
    checklistPath?: string | null;
    checklistContent?: string;
    tracePath?: string | null;
    traceContent?: string | null;
  };
  return {
    sessionId: p.sessionId ?? "?",
    checklistPath: p.checklistPath ?? null,
    checklistLen: p.checklistContent?.length ?? 0,
    tracePath: p.tracePath ?? null,
    traceLen: p.traceContent?.length ?? 0,
  };
});

// ── harness/fileEdited — full before/after file content per agent edit ──

registerPayloadSerializer("harness/fileEdited", (payload: unknown) => {
  const p = payload as {
    sessionId?: number;
    filePaths?: string[];
    now?: number;
    diffPayload?: { before?: string; after?: string };
  };
  return {
    sessionId: p.sessionId ?? "?",
    fileCount: p.filePaths?.length ?? 0,
    filePaths: p.filePaths ?? [],
    hasDiff: p.diffPayload != null,
    beforeLen: p.diffPayload?.before?.length ?? 0,
    afterLen: p.diffPayload?.after?.length ?? 0,
  };
});

// ── piRpc/* — streaming/tool payloads can be cumulative or full-file content ──

registerPayloadSerializer("piRpc/textReceived", (payload: unknown) => {
  const p = payload as { sessionId?: string; delta?: string };
  return { sessionId: p.sessionId ?? "?", deltaLen: p.delta?.length ?? 0 };
});

registerPayloadSerializer("piRpc/thinkingReceived", (payload: unknown) => {
  const p = payload as { sessionId?: string; delta?: string };
  return { sessionId: p.sessionId ?? "?", deltaLen: p.delta?.length ?? 0 };
});

registerPayloadSerializer("piRpc/toolCallUpdate", (payload: unknown) => {
  const p = payload as { sessionId?: string; id?: string; name?: string; input?: string };
  return {
    sessionId: p.sessionId ?? "?",
    id: p.id ?? "?",
    name: p.name ?? "?",
    inputLen: p.input?.length ?? 0,
  };
});

function summarizePiToolInput(input: unknown): Record<string, unknown> {
  const p = input as Record<string, unknown> | undefined;
  const edits = Array.isArray(p?.edits) ? p.edits : undefined;
  return {
    path: (p?.path as string | undefined) ?? (p?.file_path as string | undefined) ?? null,
    commandLen: (p?.command as string | undefined)?.length ?? 0,
    contentLen: (p?.content as string | undefined)?.length ?? 0,
    editCount: edits?.length ?? (p?.oldText || p?.old_text ? 1 : 0),
  };
}

registerPayloadSerializer("piRpc/toolUseStarted", (payload: unknown) => {
  const p = payload as { sessionId?: string; id?: string; name?: string; input?: unknown };
  return {
    sessionId: p.sessionId ?? "?",
    id: p.id ?? "?",
    name: p.name ?? "?",
    input: summarizePiToolInput(p.input),
  };
});

registerPayloadSerializer("piRpc/toolUseEnded", (payload: unknown) => {
  const p = payload as {
    sessionId?: string;
    toolUseId?: string;
    content?: string;
    isError?: boolean;
    toolName?: string;
    filePath?: string;
    diffPayload?: { before?: string; after?: string; hunks?: unknown[] };
  };
  return {
    sessionId: p.sessionId ?? "?",
    toolUseId: p.toolUseId ?? "?",
    toolName: p.toolName ?? null,
    filePath: p.filePath ?? null,
    isError: Boolean(p.isError),
    contentLen: p.content?.length ?? 0,
    hasDiff: p.diffPayload != null,
    beforeLen: p.diffPayload?.before?.length ?? 0,
    afterLen: p.diffPayload?.after?.length ?? 0,
    hunkCount: p.diffPayload?.hunks?.length ?? 0,
  };
});

function summarizeRepoStatuses(payload: unknown): Record<string, unknown> {
  const repos = Array.isArray(payload) ? payload : [];
  return {
    repoCount: repos.length,
    repos: repos.map((repo) => {
      const p = repo as { repoRoot?: string; branch?: string; files?: unknown[] };
      return {
        repoRoot: p.repoRoot ?? "?",
        branch: p.branch ?? "?",
        fileCount: p.files?.length ?? 0,
      };
    }),
  };
}

registerPayloadSerializer("git/allReposGitStatusLoaded", summarizeRepoStatuses);
registerPayloadSerializer("git/allReposGitStatusRefreshed", summarizeRepoStatuses);

function estimatePayloadSize(payload: unknown): number {
  if (typeof payload === "string") return payload.length;
  try {
    return JSON.stringify(payload).length;
  } catch {
    return 0;
  }
}

function summarizeUnknownPayload(payload: unknown): Record<string, unknown> {
  if (payload === undefined || payload === null) return {};
  if (Array.isArray(payload)) {
    return {
      payloadType: "array",
      itemCount: payload.length,
      sizeEstimate: estimatePayloadSize(payload),
    };
  }
  if (typeof payload === "object") {
    const keys = Object.keys(payload as Record<string, unknown>);
    return {
      payloadType: "object",
      keys: keys.slice(0, 20),
      keyCount: keys.length,
      sizeEstimate: estimatePayloadSize(payload),
    };
  }
  return {
    payloadType: typeof payload,
    sizeEstimate: estimatePayloadSize(payload),
  };
}

/** First matching built-in prefix wins; failures propagate to the caller's log boundary. */
export function serializeActionLogPayload(type: string, payload: unknown): Record<string, unknown> {
  for (const [prefix, serializer] of payloadSerializers) {
    if (type.startsWith(prefix)) {
      return serializer(payload);
    }
  }
  return summarizeUnknownPayload(payload);
}
