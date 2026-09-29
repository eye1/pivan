---
task: T1074
pr: pending
category: Added
release_note_required: true
---

- T1074 — Disposable development smoke can explicitly select its checkout's source harness with `--source-harness`, avoiding misleading installed-helper smoke results.
  - Technical: Fail-closed source probes, run-local dispatch and retained selection/invocation identity keep source evidence separate from native operation success.
  - Risk/Migration: Opt-in only; default launches and installed tooling are unchanged.
