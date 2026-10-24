---
task: T1410
pr: pending
category: Changed
release_note_required: true
---

- T1410 — Bundled skill paths now use 12-character SHA-256 prefixes, and session preparation retains at most ten owned skill generations instead of growing the cache indefinitely.
  - Technical: Updated writers coordinate oldest-first pruning and atomic publication; retained legacy 64-character generations remain previewable, and collisions or unsafe/ambiguous contents fail closed without overwriting them.
  - Risk/Migration: Strict eviction includes generations referenced by running or resumed sessions, so their original helper/read/preview paths can disappear. No sessions or saved history are rewritten; rollback cannot restore deleted paths. Older app writers do not enforce the new cap. Source delivery does not install the change or authorize manual cache cleanup.
