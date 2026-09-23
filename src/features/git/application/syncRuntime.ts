import type { GitSyncDiagnostic } from "../../../shared/git";
import {
  advanceNativeGitSyncFailure,
  type NativeGitSyncFailureEpisode,
} from "../domain/nativeGitSyncFailurePolicy";
import type { GitClock, GitTrace } from "./statusRuntime";

type Diagnostic = Omit<GitSyncDiagnostic, "updatedAt">;
export interface SyncFacts {
  snapshot(): { lastAttemptAt: number | null; running: boolean; pendingPaths: string[] };
  started(at: number): void;
  succeeded(paths: string[], checkedAt: number): void;
  failed(): void;
  diagnostic(value: GitSyncDiagnostic): void;
  fallback(error: unknown, sourceAction: string, diagnostic: Diagnostic): void;
  refreshStatus(): Promise<unknown>;
  refreshWorkspace(): Promise<unknown>;
}

/** Independent cleanup/turn-done failure histories; native operations own all
 * repository mutation, admission and recovery. No new frontend retry loop. */
export function createGitSyncRuntime(capabilities: {
  enabled(): boolean;
  clock: Pick<GitClock, "now" | "elapsed">;
  trace: GitTrace;
  markAttempt(): void;
  turnDone(paths: string[]): Promise<string>;
  cleanup(): Promise<string>;
  pull(): Promise<string>;
}) {
  const { clock, trace } = capabilities;
  const episodes: Record<"pi-turn-done" | "harness-cleanup", NativeGitSyncFailureEpisode | null> = {
    "pi-turn-done": null,
    "harness-cleanup": null,
  };
  async function run(
    request:
      | { source: "pi-turn-done"; sessionId: string }
      | { source: "harness-cleanup"; reasonPath: string },
    facts: SyncFacts,
  ) {
    if (!capabilities.enabled()) return;
    const state = facts.snapshot();
    const { source } = request;
    if (state.lastAttemptAt === null) episodes[source] = null;
    if (state.running) return;
    const paths = source === "pi-turn-done" ? state.pendingPaths : [];
    if (source === "pi-turn-done" && paths.length === 0) return;
    const context: Record<string, string | number | boolean> =
      request.source === "pi-turn-done"
        ? { sessionId: request.sessionId, pathCount: paths.length }
        : { reasonPath: request.reasonPath };
    const event = source === "pi-turn-done" ? "gitSync" : "harnessGitCleanup";
    const diagnostic = (value: Diagnostic) =>
      facts.diagnostic({ ...value, updatedAt: clock.now() });
    capabilities.markAttempt();
    facts.started(clock.now());
    try {
      const startedAt = clock.elapsed();
      trace(`${event}Start`, context);
      const messages =
        source === "pi-turn-done"
          ? [await capabilities.turnDone(paths)]
          : [await capabilities.cleanup(), await capabilities.pull()];
      trace(`${event}End`, {
        ...context,
        durationMs: Math.round(clock.elapsed() - startedAt),
        ok: true,
      });
      facts.succeeded(paths, clock.now());
      episodes[source] = null;
      const warning = messages.find((message) => message.startsWith("⚠️"));
      if (warning) diagnostic({ source, severity: "warning", message: warning, retryable: false });
      if (source === "harness-cleanup") await facts.refreshWorkspace().catch(() => null);
      await facts.refreshStatus();
    } catch (error) {
      trace(`${event}End`, { ...context, ok: false });
      facts.failed();
      const decision = advanceNativeGitSyncFailure(request, episodes[source], error);
      episodes[source] = decision.episode;
      if (decision.outcome === "diagnostic") diagnostic(decision.diagnostic);
      else if (decision.outcome === "fallback") {
        const message = error instanceof Error ? error.message : String(error);
        facts.fallback(
          error,
          request.source === "pi-turn-done"
            ? "Pi git sync"
            : `harness git cleanup after ${request.reasonPath}`,
          {
            source,
            severity: "error",
            retryable: false,
            message:
              request.source === "pi-turn-done"
                ? `Pi git sync failed: ${message}`
                : `Harness git cleanup failed after ${request.reasonPath}: ${message}`,
          },
        );
      }
      await facts.refreshStatus();
    }
  }
  return {
    flush: (sessionId: string, facts: SyncFacts) =>
      run({ source: "pi-turn-done", sessionId }, facts),
    cleanup: (reasonPath: string, facts: SyncFacts) =>
      run({ source: "harness-cleanup", reasonPath }, facts),
  };
}
