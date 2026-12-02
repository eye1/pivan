# 0006. The tool boundary guard is a deny-first check, not a sandbox

Related guide: [tool boundary guard](../tool-boundary-guard.md).

## Context

The guard inspects Bash commands before Pi runs them. Shell is too rich to model exactly, and a guard that pretends to be a sandbox gives false confidence or blocks legitimate work.

## Decision

- **Two independent policies.** The baseline is deny-only and does not share strict's permitted-syntax table. Strict has its own allow-list of roots, executables, options and context. Neither reuses the other's table, and the legacy heuristic extractor is a convenience, not canonical confinement.
- **One gate and one delegate.** A single native-owned extension wires the gate and the sole Bash delegate by explicit closure. No event-bus or global registration claim can defer a strict check to a missing or unrelated extension. Parser assets load lazily and fail closed, from absolute asset paths only.
- **Not a shell parser.** Uncertain quoting, evaluation, compound syntax or redirection disables recognition and leaves the original text visible to the ordinary checks. Unquoted expansion that can split or glob is deliberately not modeled.
- **Data recognizers are narrow.** They isolate only direct commands beside ordinary redirects, never exempt a redirected member, heredoc or nested code, and never scan argument data that merely looks like a command. A `pivan-harness trace append … --stdin` heredoc body is inert data only when exactly one single-quoted heredoc feeds a proven append line; any other uncertainty yields no span.
- **Roots and paths.** Only exact selected roots are scan roots, never parent repo or worktree containers. Observation uses only the supplied home identity and never lists or reads it; both `/var` and `/private/var` spellings matter on macOS. Broken links count as existing, never as missing ancestors. Only traversal forms, not a bare slash or tilde in prose, trigger the broad-parent fallback. Unresolved suffixes are plain components that cannot introduce a link at observation time; creation still has a documented check/use race.
- **Startup context.** The check describes the exact native-generated Bash startup. The generator owns startup semantics, not a user-supplied hash or a later origin receipt. Version 1 changes only `PATH` and allowlisted Pivan exports and uses isolated Python imports. Fixed platform utilities are identified by fixed identity, never by basename or `PATH` shadows. Dynamic source aliases are deliberately absent: only generator-owned literal exports are authorization inputs, and a later diagnostic receipt is never pre-execution authorization.
- **Log origin.** The origin hook is loaded explicitly by native Pivan, never by resource discovery, and delegates unchanged for configurations that cannot admit an observationally quiet hook. Unproven context stays plain in the UI. Each new, resumed or forked session gets a new runtime instance and never reuses the old manager or identity.
- **Replay** reconstructs context only when given explicitly, never from today's environment. Blocked-call bodies never leave memory.
- **Read inference** for Cockpit is display metadata only and independent of guard decisions. File opens use `O_NOFOLLOW` and `O_NONBLOCK` so a final-component symlink is not resolved and a FIFO cannot hang the reader.

## Consequences

- The guard cannot be relied on as confinement. A change that needs a stronger guarantee must add it to strict, not to the legacy extractor.
- When recognition is uncertain the command stays visible to the checks, which is the safe direction.

## Code location

- `src/piExtensions/pivanBoundaryRuntime.mjs`
- `src/piExtensions/pivanLogOrigin.mjs`
- `src/piExtensions/pivanSessionCatalog.ts`
- `src/piExtensions/toolBoundaryBaseline.ts`
- `src/piExtensions/toolBoundaryProtected.ts`
- `src/piExtensions/toolBoundaryRoots.ts`
- `src/piExtensions/toolBoundaryPaths.ts`
- `src/piExtensions/toolBoundaryContext.ts` — `trustedSystemExecutable`, `bindBashContext`
- `src/piExtensions/toolBoundaryLegacy.ts` — `findSimpleShellSegments`, `findBundledReaderSpans`
- `src/piExtensions/toolBoundaryParser.ts`
- `src/piExtensions/toolBoundaryTraceData.ts` — `findTraceStdinBodySpans`
- `src/piExtensions/toolBoundaryReplay.ts` — `replayBlockedCalls`
- `src/piExtensions/bashReadEstimate.ts`
- `src/piExtensions/bashReadInference.ts`
- `src-tauri/src/tool_boundary_context.rs`
- `src-tauri/src/pi_rpc_ops.rs`
