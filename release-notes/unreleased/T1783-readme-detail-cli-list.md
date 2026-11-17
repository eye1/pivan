---
task: T1783
pr: pending
category: Changed
release_note_required: true
---

- T1783 — The README now explains why projects slow down and how an agent makes discipline cheap, with a sketch, and shows the four levels of detail as small screenshots. The harness CLI reference starts with a list of every command.
  - Technical: adds `docs/images/detail-levels.webp` and its source section in `docs/pitch/visuals.html`; edits `README.md`, `docs/pitch/README.md`, one sentence in `docs/dev-bridge.md` and `docs/pivan-harness-cli.md` (new `## Commands` section). A new test in `tools/pivan-harness/tests/test_cli.py` keeps that list in step with the help catalog. No behaviour change.
  - Risk/Migration: none.
