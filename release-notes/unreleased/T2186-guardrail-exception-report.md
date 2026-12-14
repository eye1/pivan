---
task: T2186
category: Added
release_note_required: true
---

- T2186 — Contributors can run `python3 scripts/guardrail_exceptions.py` to see every registered guardrail exception and inline suppression in one report, with what changed since a Git ref, weakly justified and oldest rows, and `--json` output.
  - Risk/Migration: none; read-only and not wired into CI.
