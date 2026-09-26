---
task: T1039
pr: pending
category: Changed
release_note_required: true
---

- T1039 — Upgrade bundled Pi to 0.87.1, exposing its latest provider models through existing model selection while preserving session history, tool boundaries and saved preferences.
  - Technical: Retains external Node.js 22.19.0+, explicit guard loading and authoritative run settlement. Prevents newly implicit paid cache-warming requests while honoring explicit global Pi cache-warming settings.
  - Risk/Migration: No preference migration or app install is performed by this task; the upgraded bundle ships with a later Pivan build/release.
