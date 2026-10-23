import type { GitOperationReference, GitSyncDiagnostic } from "../../../shared/git";

/** Compact native sideband only; payload/argv/output never enters diagnostics. */
export function gitFailureFacts(error: unknown): {
  message: string;
  operationReferences?: GitOperationReference[];
} {
  const raw = error instanceof Error ? error.message : String(error);
  const marker = "\n[Pivan Git operation references: ";
  const position = raw.lastIndexOf(marker);
  if (position < 0 || !raw.endsWith("]")) return { message: raw };
  try {
    const value: unknown = JSON.parse(raw.slice(position + marker.length, -1));
    if (!Array.isArray(value) || value.length > 8) return { message: raw };
    const references: GitOperationReference[] = [];
    for (const item of value) {
      if (
        typeof item !== "object" ||
        item === null ||
        !("store" in item) ||
        !("operationId" in item) ||
        typeof item.store !== "string" ||
        !item.store.startsWith("/") ||
        item.store.length > 4096 ||
        typeof item.operationId !== "string" ||
        !/^[a-f0-9]{32}$/.test(item.operationId)
      )
        return { message: raw };
      references.push({ store: item.store, operationId: item.operationId });
    }
    return { message: raw.slice(0, position), operationReferences: references };
  } catch {
    return { message: raw };
  }
}

type NativeGitSyncTransientKind = "index-lock" | "unpushed-commits" | "dirty-rebase";

export interface NativeGitSyncFailureEpisode {
  readonly kind: NativeGitSyncTransientKind;
  readonly consecutiveFailures: number;
  readonly noticeShown: boolean;
}

type NativeGitSyncFailureContext =
  | { source: "pi-turn-done" }
  | { source: "harness-cleanup"; reasonPath: string };

type NativeGitSyncFailureDiagnostic = Omit<GitSyncDiagnostic, "updatedAt">;

type NativeGitSyncFailureDecision =
  | { outcome: "fallback"; episode: null }
  | { outcome: "silent"; episode: NativeGitSyncFailureEpisode }
  | {
      outcome: "diagnostic";
      episode: NativeGitSyncFailureEpisode;
      diagnostic: NativeGitSyncFailureDiagnostic;
    };

function classifyTransientFailure(
  context: NativeGitSyncFailureContext,
  error: unknown,
): NativeGitSyncTransientKind | null {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const message = rawMessage.replace(/\\/g, "/").toLowerCase();
  if (
    message.includes("unable to create") &&
    message.includes("index.lock") &&
    message.includes("file exists")
  ) {
    return "index-lock";
  }
  if (
    context.source === "harness-cleanup" &&
    message.includes("primary checkout has") &&
    message.includes("unpushed commit") &&
    message.includes("refusing to move main before harness sync")
  ) {
    return "unpushed-commits";
  }
  const isRebaseRefusal =
    message.includes("cannot pull with rebase") || message.includes("cannot rebase");
  const hasDirtyWorktreeReason =
    message.includes("unstaged changes") ||
    message.includes("uncommitted changes") ||
    message.includes("your index contains uncommitted changes");
  return isRebaseRefusal && hasDirtyWorktreeReason ? "dirty-rebase" : null;
}

function transientDiagnostic(
  context: NativeGitSyncFailureContext,
  kind: NativeGitSyncTransientKind,
): NativeGitSyncFailureDiagnostic {
  if (context.source === "harness-cleanup" && kind === "dirty-rebase") {
    return {
      source: "harness-cleanup",
      severity: "error",
      message:
        "Scheduled harness cleanup is still blocked because the primary Pivan checkout has local changes and Git refused to rebase.",
      detail:
        "Pivan retried the cleanup several times and will keep retrying; commit or move the local changes, or wait for the condition to clear, then retry sync.",
      retryable: false,
    };
  }

  const message =
    context.source === "pi-turn-done"
      ? kind === "index-lock"
        ? "Git reported index-lock contention, so Pi git sync paused."
        : "The primary Pivan checkout is temporarily busy with local changes, so Pi git sync paused."
      : kind === "index-lock"
        ? "Git reported index-lock contention during harness cleanup."
        : "The primary Pivan checkout has an unpushed local commit, so harness cleanup paused before moving main.";
  return {
    ...(kind === "index-lock" ? { kind: "index-lock" as const } : {}),
    source: context.source,
    severity: "info",
    message,
    detail:
      kind === "index-lock"
        ? "This is a historical error, not proof of a current lock or live holder. Pivan will retry automatically."
        : "Pivan will retry automatically; no action is needed unless this keeps happening.",
    retryable: true,
  };
}

/** Restore native retained failure counts without replaying missed events. */
export function projectBackgroundGitFailure(
  reasonPath: string,
  error: string,
  failureCount: number,
) {
  const context = { source: "harness-cleanup" as const, reasonPath };
  const kind = classifyTransientFailure(context, error);
  return advanceNativeGitSyncFailure(
    context,
    kind
      ? {
          kind,
          consecutiveFailures: Math.max(0, failureCount - 1),
          noticeShown: false,
        }
      : null,
    error,
  );
}

/** Classify and advance one consumer's episode; callers retain all IO and reset ownership. */
export function advanceNativeGitSyncFailure(
  context: NativeGitSyncFailureContext,
  previous: NativeGitSyncFailureEpisode | null,
  error: unknown,
): NativeGitSyncFailureDecision {
  const kind = classifyTransientFailure(context, error);
  if (
    kind === null ||
    (context.source === "harness-cleanup" &&
      kind === "dirty-rebase" &&
      context.reasonPath !== "scheduled-refresh")
  ) {
    return { outcome: "fallback", episode: null };
  }

  const episode: NativeGitSyncFailureEpisode = {
    kind,
    consecutiveFailures: previous?.kind === kind ? previous.consecutiveFailures + 1 : 1,
    noticeShown: previous?.kind === kind && previous.noticeShown,
  };
  const threshold = context.source === "harness-cleanup" && kind === "dirty-rebase" ? 3 : 2;
  if (episode.consecutiveFailures < threshold || episode.noticeShown) {
    return { outcome: "silent", episode };
  }
  const facts = gitFailureFacts(error);
  const indexPath =
    kind === "index-lock"
      ? /unable to create ['"](\/[^\r\n'"]+?)\.lock['"]/i.exec(facts.message)?.[1]
      : undefined;
  return {
    outcome: "diagnostic",
    episode: { ...episode, noticeShown: true },
    diagnostic: {
      ...transientDiagnostic(context, kind),
      ...(indexPath ? { indexPath } : {}),
      ...(facts.operationReferences ? { operationReferences: facts.operationReferences } : {}),
    },
  };
}
