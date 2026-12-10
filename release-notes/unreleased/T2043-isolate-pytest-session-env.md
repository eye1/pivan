---
task: T2043
category: Internal
release_note_required: true
reason: harness test-environment isolation only; no operator-facing behavior change
---

- T2043 — Harness tests no longer pick up the running Pivan session's task, channel or shell-startup variables, so a local test run can't write fixture PR records into a live task.
  - Technical: `tools/pivan-harness/tests/conftest.py` clears every inherited `PIVAN_*` variable plus `BASH_ENV`/`ENV` per session and per test; new `test_session_env_isolation.py` regression test.
  - Risk/Migration: none.
