# Architecture decision records

One file per decision, named `NNNN-slug.md`. Maintained source code carries no comments ([ADR 0001](0001-no-code-comments.md)), so a decision that code alone cannot show is recorded here and the code is found by path and symbol.

## Template

```markdown
# NNNN. Title

## Context

What forced the decision: the constraint, the failure or the trade-off.

## Decision

What the code does and what it deliberately does not do.

## Consequences

What this makes easy, what it makes hard, and what a change must keep true.

## Code location

- `path/to/file` — `symbol`
```

Rules:

- In each Code location bullet, put the repository-relative path in backticks first, then any symbols in backticks. Use paths and symbols, never line numbers.
- Include exactly one index row per ADR. [`scripts/check_adr_code_locations.py`](../../scripts/check_adr_code_locations.py) enforces the index and Code location rules.
- Link an existing guide section instead of repeating it.
- A hack is not a decision. Track it as a task in the workspace and leave it out of an ADR.
- Related decisions share one ADR. A new decision gets the next free number; an ADR is edited in place when its decision changes.

## Index

| ADR                                                         | Decision                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------- |
| [0001](0001-no-code-comments.md)                            | Maintained source contains no comments                            |
| [0002](0002-executable-resolution-and-path.md)              | Executable lookup and PATH augmentation                           |
| [0003](0003-package-owned-python-runtime.md)                | The harness runs on the package-owned Python runtime              |
| [0004](0004-file-watching-ownership.md)                     | File watching uses explicit, topology-only subscriptions          |
| [0005](0005-unsafe-ffi-invariants.md)                       | Invariants behind each `unsafe` block                             |
| [0006](0006-tool-boundary-guard-design.md)                  | The tool boundary guard is a deny-first check, not a sandbox      |
| [0007](0007-task-retention-and-scratch-safety.md)           | Retention and scratch effects need fresh proof and exclusion      |
| [0008](0008-ci-applicability-and-coverage-proof.md)         | CI applicability fails closed and never counts skips as passes    |
| [0009](0009-demo-transport-seam.md)                         | Demo mode enters only through the native transport seam           |
| [0010](0010-editor-save-echo-and-monaco-lifecycle.md)       | Editor saves are echo-guarded and Monaco owns its text            |
| [0011](0011-production-app-identity-for-screen-capture.md)  | Production smoke needs a stable signed app identity               |
| [0012](0012-dev-only-state-log.md)                          | The action log is a development tool                              |
| [0013](0013-frontend-state-ownership-choices.md)            | Frontend state stays in its single owner                          |
| [0014](0014-atomic-writes-and-managed-tools-store.md)       | Durable files are replaced atomically                             |
| [0015](0015-frontend-lint-baseline.md)                      | Frontend lint limits and the hotspot baseline                     |
| [0016](0016-git-scanning-and-staging.md)                    | Git scanning, staging and comparison choices                      |
| [0017](0017-local-full-ci-portability.md)                   | Local full CI runs on macOS Bash 3.2 and a probed toolchain       |
| [0018](0018-kanban-json-wire-handling.md)                   | Kanban JSON keeps unknown fields opaque and nulls explicit        |
| [0019](0019-provider-secrets-are-borrowed.md)               | Provider secrets are borrowed for transport only                  |
| [0020](0020-uncertain-effects-are-observed-not-replayed.md) | An effect that may have happened is observed, never replayed      |
| [0021](0021-tolerant-tool-path-links.md)                    | Tool-call file links are derived per path, not proven per command |
| [0022](0022-one-line-installer-verification.md)             | One-line installation requires the published checksum sidecar     |
| [0023](0023-harness-layers.md)                              | The Python harness is layered around its task-state rules         |
