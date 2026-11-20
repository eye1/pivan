---
task: T1831
pr: pending
category: Changed
release_note_required: true
---

- T1831 — Frontend tests now catch named selectors and selector instability that begins after mount, protecting Session and Cockpit activity backed by canonical diff records.
  - Technical: Test Providers check every selector call; ordinary warnings still forward normally. The state testing guide describes the enforced contract.
  - Risk/Migration: Production behavior and Provider settings are unchanged.
