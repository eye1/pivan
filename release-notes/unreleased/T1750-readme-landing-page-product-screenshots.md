---
task: T1750
pr: pending
category: Changed
release_note_required: true
---

- T1750 — The repository README is now a short product landing page with six product screenshots (Kanban board, task details, analytics, and the Cockpit Session, Indicators and Diff tabs).
  - Technical: Images live in `docs/images/` as lossless WebP without EXIF/XMP. Installer, contributor and release details the README used to repeat stay in `SETUP.md`, `docs/development-testing.md` and `docs/release-notes.md`. `docs/dev-bridge.md` records the curated product-image exception to the no-committed-screenshots rule.
  - Risk/Migration: none; documentation and assets only.
