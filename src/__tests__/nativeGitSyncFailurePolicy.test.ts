import { describe, expect, it } from "vitest";
import {
  advanceNativeGitSyncFailure,
  type NativeGitSyncFailureEpisode,
} from "../features/git/domain/nativeGitSyncFailurePolicy";

const pi = { source: "pi-turn-done" } as const;
const scheduled = { source: "harness-cleanup", reasonPath: "scheduled-refresh" } as const;
const cleanup = { source: "harness-cleanup", reasonPath: "/ws/README.md" } as const;
const lock = "Unable to create '/ws/.git/index.lock': File exists";
const dirty = "cannot pull with rebase: You have unstaged changes";
const unpushed =
  "Primary checkout has 1 unpushed commit(s); refusing to move main before harness sync.";
const retryDetail =
  "Pivan will retry automatically; no action is needed unless this keeps happening.";

const cases = [
  {
    context: pi,
    error: lock,
    kind: "index-lock",
    threshold: 2,
    message: "Git reported index-lock contention, so Pi git sync paused.",
  },
  {
    context: pi,
    error: dirty,
    kind: "dirty-rebase",
    threshold: 2,
    message:
      "The primary Pivan checkout is temporarily busy with local changes, so Pi git sync paused.",
  },
  ...[cleanup, scheduled].flatMap((context) => [
    {
      context,
      error: lock,
      kind: "index-lock",
      threshold: 2,
      message: "Git reported index-lock contention during harness cleanup.",
    },
    {
      context,
      error: unpushed,
      kind: "unpushed-commits",
      threshold: 2,
      message:
        "The primary Pivan checkout has an unpushed local commit, so harness cleanup paused before moving main.",
    },
  ]),
  {
    context: scheduled,
    error: dirty,
    kind: "dirty-rebase",
    threshold: 3,
    message:
      "Scheduled harness cleanup is still blocked because the primary Pivan checkout has local changes and Git refused to rebase.",
  },
];

describe("native Git-sync failure policy", () => {
  it.each(cases)(
    "$context.source $kind emits exactly once at failure $threshold",
    ({ context, error, kind, threshold, message }) => {
      let previous: NativeGitSyncFailureEpisode | null = null;
      for (let count = 1; count <= threshold + 2; count += 1) {
        const before = previous && { ...previous };
        if (previous) Object.freeze(previous);
        const decision = advanceNativeGitSyncFailure(context, previous, new Error(error));
        expect(previous).toEqual(before);
        expect(decision.episode).not.toBe(previous);
        expect(decision.episode).toEqual({
          kind,
          consecutiveFailures: count,
          noticeShown: count >= threshold,
        });
        if (count === threshold) {
          expect(decision).toEqual({
            outcome: "diagnostic",
            episode: decision.episode,
            diagnostic: {
              ...(kind === "index-lock" ? { kind: "index-lock", indexPath: "/ws/.git/index" } : {}),
              source: context.source,
              severity: threshold === 3 ? "error" : "info",
              message,
              detail:
                threshold === 3
                  ? "Pivan retried the cleanup several times and will keep retrying; commit or move the local changes, or wait for the condition to clear, then retry sync."
                  : kind === "index-lock"
                    ? "This is a historical error, not proof of a current lock or live holder. Pivan will retry automatically."
                    : retryDetail,
              retryable: threshold !== 3,
            },
          });
        } else {
          expect(decision.outcome).toBe("silent");
          expect(decision).not.toHaveProperty("diagnostic");
        }
        previous = decision.episode;
      }
    },
  );

  it.each([lock, new Error(lock.toUpperCase().replace(/\//g, "\\")), { toString: () => lock }])(
    "normalizes strings, Error messages, and String(error): %s",
    (error) => {
      expect(advanceNativeGitSyncFailure(pi, null, error)).toEqual({
        outcome: "silent",
        episode: { kind: "index-lock", consecutiveFailures: 1, noticeShown: false },
      });
    },
  );

  it.each(["cannot pull with rebase", "cannot rebase"])(
    "accepts each existing dirty-worktree phrase with %s",
    (prefix) => {
      for (const phrase of [
        "unstaged changes",
        "uncommitted changes",
        "your index contains uncommitted changes",
      ]) {
        expect(advanceNativeGitSyncFailure(pi, null, `${prefix}: ${phrase}`)).toMatchObject({
          outcome: "silent",
          episode: { kind: "dirty-rebase" },
        });
      }
    },
  );

  it.each([
    "Unable to create .git/index.lock: permission denied",
    "Unable to create .git/HEAD.lock: File exists",
    ".git/index.lock: File exists",
    "cannot pull with rebase: conflict",
    "cannot merge: unstaged changes",
    "Primary checkout is 3 commits ahead and 2 behind origin/main.",
    "Primary checkout has 1 unpushed commit",
    "unpushed commit; refusing to move main before harness sync",
    "Primary checkout has changes; refusing to move main before harness sync",
    "Could not resolve host: github.com",
    null,
    undefined,
    42,
  ])("leaves near matches and unrelated failures to fallback: %s", (error) => {
    const previous = Object.freeze({
      kind: "index-lock" as const,
      consecutiveFailures: 2,
      noticeShown: true,
    });
    for (const context of [pi, cleanup, scheduled]) {
      expect(advanceNativeGitSyncFailure(context, previous, error)).toEqual({
        outcome: "fallback",
        episode: null,
      });
    }
    expect(previous).toEqual({ kind: "index-lock", consecutiveFailures: 2, noticeShown: true });
  });

  it("keeps unpushed commits cleanup-only and non-exact scheduled reasons persistent", () => {
    expect(advanceNativeGitSyncFailure(pi, null, unpushed).outcome).toBe("fallback");
    for (const reasonPath of ["/ws/README.md", "Scheduled-refresh", "scheduled-refresh ", ""]) {
      expect(
        advanceNativeGitSyncFailure({ source: "harness-cleanup", reasonPath }, null, dirty),
      ).toEqual({ outcome: "fallback", episode: null });
    }
  });

  it("preserves index-lock, cleanup unpushed, then dirty-rebase precedence", () => {
    for (const context of [pi, cleanup, scheduled]) {
      expect(
        advanceNativeGitSyncFailure(context, null, `${dirty}; ${unpushed}; ${lock}`),
      ).toMatchObject({ episode: { kind: "index-lock" } });
    }
    expect(advanceNativeGitSyncFailure(cleanup, null, `${dirty}; ${unpushed}`)).toMatchObject({
      episode: { kind: "unpushed-commits" },
    });
    expect(advanceNativeGitSyncFailure(pi, null, `${dirty}; ${unpushed}`)).toMatchObject({
      episode: { kind: "dirty-rebase" },
    });
  });

  it.each(cases)(
    "kind changes restart $context.source $kind episodes",
    ({ context, error, kind }) => {
      const previous = Object.freeze({
        kind: kind === "index-lock" ? ("dirty-rebase" as const) : ("index-lock" as const),
        consecutiveFailures: 8,
        noticeShown: true,
      });
      expect(advanceNativeGitSyncFailure(context, previous, error)).toEqual({
        outcome: "silent",
        episode: { kind, consecutiveFailures: 1, noticeShown: false },
      });
      expect(previous.consecutiveFailures).toBe(8);
      expect(previous.noticeShown).toBe(true);
    },
  );
});
