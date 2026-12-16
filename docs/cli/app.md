# CLI — App and machine interface

← [Command index](../pivan-harness-cli.md)

Find the app JSON contract and protected-branch monitoring enrollment.

## Independent application contract

Native app automation uses `pivan-harness app`, a versioned, allowlisted JSON interface, rather than agent command arguments or private script paths. See [App operational interface](../app-operations.md) for the complete caller/effect matrix, wire schema, deadlines, cancellation and installer compatibility. Existing agent commands, help, exits and diagnostics remain supported. Protected-branch observation is fact-only and separate from checked foreground delivery.

## Protected-branch monitoring enrollment

`task-pr` outcomes and `task-finalize` tails (through the internal remote-CI registration script; the public `kanban-remote-ci` command is retired) enroll a durable workspace-owned repository plus optional finite task/PR revision context. Their version-1 receipt names `monitoring: "protected-branches"`, repository, association ID, generation and whether registration changed state. It is not hosted coverage, merge approval or task success. Duplicate activity coalesces canonical provider identity; new task activity does not append an indefinite historical alarm.

The internal observe entry (`rh-kanban-remote-ci.py observe`) accepts `--workspace`, not a task selector. It and the app's `remote-ci.observe` call the same [observation use case](../monitoring-workflows.md#contracts-and-single-owners). Its explicit version-2 result contains task-reference eligibility, actual protection anchors and definition-led latest non-PR workflow/ref executions, retained frozen/pending finite contexts, scoped evidence/attempt times, summary and diagnostics. Registration receipts remain version 1. State lives under the exact selected workspace Git directory at `pivan-branch-health/state.json`; validated v1 state is upgraded without resetting facts, while malformed/unsupported/unavailable identity refuses. The app's `refreshMetadata` input and the internal CLI's `--refresh-metadata` flag explicitly invalidate eligible metadata under the same single-flight and provider/time bounds. No flag bypasses observation ownership or certifies a check.

[Monitoring workflows](../monitoring-workflows.md#protected-branch-health) owns what observation does: 72-hour task-reference eligibility, latest-execution reporting, saved CI=no omission, metadata reuse and 180-second cadence, retained history and frozen results, budgets, aliases and limits. A monitoring result is never saved merge setup, finite delivery proof or a passed check.

Explicit saved hosted-CI gates require a separate provider-bound workflow and saved check scope. A repository monitoring receipt cannot satisfy them; missing enrollment identity refuses even if monitoring enrollment succeeded. Protection discovery never overwrites [saved checked-merge setup](source.md#saved-repository-ci-setup). No live migration, notification replay or worker start follows.
