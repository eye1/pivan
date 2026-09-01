---
task: T846
pr: pending
category: Fixed
release_note_required: true
---
- T846 — Fixed the installed `pivan-harness` runtime contract so the launcher and Pi RPC sessions use Pivan's managed Python entrypoint instead of ambient system Python.
  - Technical: the unified installer repairs `/usr/local/share/pivan-harness/python/bin/python3` as the managed Python 3.12 entrypoint, the launcher uses only that package-owned path, and nested helpers reuse `PIVAN_HARNESS_PYTHON`.
  - Risk/Migration: operators should reinstall or repair with `Install Pivan.pkg` if the managed runtime path is missing.
