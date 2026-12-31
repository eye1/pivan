# 0006. The tool boundary guard is a deny-first check, not a sandbox

Related guide: [tool boundary guard](../tool-boundary-guard.md).

## Context

The guard inspects Bash commands before Pi runs them. Shell is too rich to model exactly, and a guard that pretends to be a sandbox gives false confidence or blocks legitimate work.

## Decision

- **Two independent policies.** Baseline denies protected targets and broad scans; strict independently requires supported syntax, roots, executables and context. Strict still enforces baseline denials, but baseline allowance never grants strict permission.
- **One gate and one delegate.** A single native-owned extension wires the gate and the sole Bash delegate by explicit closure. No event-bus or global registration claim can defer a strict check to a missing or unrelated extension. Parser assets load lazily from absolute asset paths only.
- **Parsing does not execute Bash.** The guard uses shell syntax and operand roles to distinguish paths from data without evaluating a command. The [guard guide](../tool-boundary-guard.md#baseline-operand-roles) defines what baseline checks, including nested code and opaque interpreter input.
- **Roots and paths.** Only exact selected roots are scan roots, never parent repo or worktree containers. Observation uses only the supplied home identity and never lists or reads it; both `/var` and `/private/var` spellings matter on macOS. Broken links count as existing, never as missing ancestors. Only traversal forms, not a bare slash or tilde in prose, trigger the broad-parent fallback. Unresolved suffixes are plain components that cannot introduce a link at observation time; creation still has a documented check/use race.
- **Startup context.** The check describes the exact native-generated Bash startup. The generator owns startup semantics, not a user-supplied hash or a later origin receipt. Version 1 changes only `PATH` and allowlisted Pivan exports and uses isolated Python imports. Fixed platform utilities are identified by fixed identity, never by basename or `PATH` shadows. Dynamic source aliases are deliberately absent: only generator-owned literal exports are authorization inputs, and a later diagnostic receipt is never pre-execution authorization.
- **Log origin.** The origin hook is loaded explicitly by native Pivan, never by resource discovery, and delegates unchanged for configurations that cannot admit an observationally quiet hook. Unproven context stays plain in the UI. Each new, resumed or forked session gets a new runtime instance and never reuses the old manager or identity.
- **Read inference** for Cockpit is display metadata only and independent of guard decisions. File opens use `O_NOFOLLOW` and `O_NONBLOCK` so a final-component symlink is not resolved and a FIFO cannot hang the reader.

## Consequences

- Neither policy is filesystem confinement. Work that requires confinement needs a separate isolation boundary.
- If parsing fails, baseline falls back to literal checks and strict treats the command as unknown and denies it.

## Code location

- `src/piExtensions/pivanBoundaryRuntime.mjs`
- `src/piExtensions/pivanLogOrigin.mjs`
- `src/piExtensions/pivanSessionCatalog.ts`
- `src/piExtensions/toolBoundaryBaseline.ts`
- `src/piExtensions/toolBoundaryWords.ts`
- `src/piExtensions/toolBoundaryProtected.ts`
- `src/piExtensions/toolBoundaryRoots.ts`
- `src/piExtensions/toolBoundaryPaths.ts`
- `src/piExtensions/toolBoundaryContext.ts` — `trustedSystemExecutable`, `bindBashContext`
- `src/piExtensions/toolBoundaryParser.ts`
- `src/piExtensions/bashReadEstimate.ts`
- `src/piExtensions/bashReadInference.ts`
- `src-tauri/src/tool_boundary_context.rs`
- `src-tauri/src/pi_rpc_ops.rs`
- `src-tauri/src/pi_rpc_ops/session_launch.rs`
