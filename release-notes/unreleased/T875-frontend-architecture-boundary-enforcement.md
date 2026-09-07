---
task: T875
pr: pending
category: Changed
release_note_required: true
---

- T875 — Frontend lint now enforces pure-logic React/JSX boundaries in harness and parser code, typed Tauri transport ownership in components/surfaces/hooks, and domain-only dispatch in Pi RPC event handlers.
  - Technical: Lexical import recognition avoids false positives for unrelated or shadowed invoke names; real-config regression tests cover supported forms and explicit analysis limits. Dev-bridge screenshot transport now uses its existing service owner without changing capture behavior.
  - Risk/Migration: No app behavior change or migration; contributors should use typed services and keep user intent in user handlers.
