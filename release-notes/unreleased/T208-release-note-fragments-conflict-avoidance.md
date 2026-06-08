---
task: T208
pr: 62
category: Changed
release_note_required: true
---
- T208 / PR #62 — Changed release-note capture so feature branches add per-task fragments under `release-notes/unreleased/` instead of editing the shared `RELEASE_NOTES.md` `Unreleased` block.
  - Technical: adds fragment format/validation guidance plus `scripts/collect_release_note_fragments.py` for release-cut preview and checks.
  - Risk/Migration: release-cut tasks now validate/copy/delete consumed fragments when promoting notes into a dated release section.
