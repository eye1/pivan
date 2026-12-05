# 0021. Tool-call file links are derived per path, not proven per command

Related guide: [read-only tool log previews](../editor-documents.md#read-only-tool-log-previews).

## Context

Bash tool calls in Session and Debug link file paths so the operator can open logs and scratch files. The earlier recognizer only linked what it could prove the shell produced and abandoned a whole command at a heredoc, `$(…)`, a group, `||`, `export`, `if`/`for` or a bare `cd`. Real agent commands almost always contain one of these, so a replay of 700 recent sessions linked 36% of scratch `.log` references in commands and 23% in printed output. Patching single shapes did not move that figure.

## Decision

- Recognition works per path-shaped token in text order. A path is linked when its value can be derived from the command text and the call's recorded origin; it does not have to be proven to be what the shell produced. The last textual assignment wins, and branches and loops are not simulated.
- The only interpreted command result is the `pivan-harness task-scratch path` idiom for the recorded task, because its value follows from recorded facts. Every other command result, loop variable and `read` variable is unknown.
- Clickable scope is `.log` anywhere plus any file in the originating workspace's scratch folder. Source checkout paths reached through scratch get no new command links, because underlining every source path in every command was not wanted.
- Recognition stays pure and bounded: no filesystem probe, no shell execution, no current-environment lookup, a 64 KiB scan and 128 spans.

## Consequences

- Most derivable references now link. A guessed path can be wrong; the tooltip shows the resolved path, and opening a wrong or missing file shows the preview's truthful read-only state.
- Native admission on every read and the requirement that the originating workspace is still selected are unchanged and remain the safety boundary.
- A change must keep `file:line` diagnostics, globs, URLs, `..` paths and extensionless names unlinked and keep the scan and span limits.

## Code location

- `src/features/session-interaction/domain/toolLogReferences.ts` — `toolLogReferences`
- `src/features/session-interaction/ui/ToolLogText.tsx` — `ToolLogText`
