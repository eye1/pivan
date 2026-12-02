---
task: T1911
category: Internal
release_note_required: true
---

- T1911 — Source code no longer carries comments, and CI rejects new ones. Decisions that comments used to hold are recorded as ADRs in `docs/adr/`, and the hacks they excused are tracked as tasks (T1912–T1927).
  - Technical: `scripts/check_no_comments.py` runs on every push and in `local-full-ci`; tool directives, shebangs and argparse `--help` docstrings stay allowed. Behavior and CLI `--help` output are unchanged.
  - Risk/Migration: a branch that adds a comment fails the check; delete the comment or write an ADR.
