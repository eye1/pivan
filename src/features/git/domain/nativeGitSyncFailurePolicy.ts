type NativeGitSyncTransientKind = "index-lock" | "unpushed-commits" | "dirty-rebase";

export interface NativeGitSyncFailureEpisode {
  readonly kind: NativeGitSyncTransientKind;
  readonly consecutiveFailures: number;
  readonly noticeShown: boolean;
}

type NativeGitSyncFailureContext =
  | { source: "pi-turn-done" }
  | { source: "harness-cleanup"; reasonPath: string };

interface NativeGitSyncFailureDiagnostic {
  source: NativeGitSyncFailureContext["source"];
  severity: "info" | "error";
  message: string;
  detail: string;
  retryable: boolean;
}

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
    message.includes(".git/index.lock") &&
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
        ? "Another Git process is holding .git/index.lock, so Pi git sync paused."
        : "The primary Pivan checkout is temporarily busy with local changes, so Pi git sync paused."
      : kind === "index-lock"
        ? "Another Git process is holding .git/index.lock during harness cleanup."
        : "The primary Pivan checkout has an unpushed local commit, so harness cleanup paused before moving main.";
  return {
    source: context.source,
    severity: "info",
    message,
    detail: "Pivan will retry automatically; no action is needed unless this keeps happening.",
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
  return {
    outcome: "diagnostic",
    episode: { ...episode, noticeShown: true },
    diagnostic: transientDiagnostic(context, kind),
  };
}
