---
task: T1776
pr: pending
category: Changed
release_note_required: true
---

- T1776 — Pivan now bundles Pi 1.5.2 (from 1.5.0) for GUI AI sessions, picking up upstream RPC shutdown/token-refresh and session fixes. Pivan's explicit cache-warming consent is unchanged: warming still requires an explicit saved `streaming` or `idle` choice, even though upstream Pi now defaults to idle warming.
  - Technical: exact pinned Pi package family 1.5.2 in the bundled lock (Mermaid renderer dependency `grok-mermaid` replaced by `lovely-mermaid`); preparation and runtime diagnostics expect 1.5.2; Node >=22.19.0 unchanged.
  - Risk/Migration: none for saved sessions or settings; provider default-model and Anthropic message-thread changes apply only where Pi's own defaults are used.
