---
task: T1775
pr: pending
category: Added
release_note_required: true
---

- T1775 — Pivan now has a user guide and a features page. The user guide walks from first launch to a first finished task and covers day-to-day use, cost and what to do when something goes wrong. The features page describes each screen, with screenshots.
  - Technical: documentation only. Adds `docs/user-guide.md`, `docs/features.md` and seven screenshots under `docs/images/`; links them from the README, SETUP and the product overview. The README, product overview and components overview now say that GitHub pull requests are the default and preferred way to deliver but are not enforced. The curated-image rule in `docs/dev-bridge.md` now covers the user-facing guides.
  - Risk/Migration: none.
