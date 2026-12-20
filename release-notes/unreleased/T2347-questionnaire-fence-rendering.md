---
task: T2347
category: Fixed
release_note_required: true
---

- T2347 — Questionnaires render as interactive forms when the assistant tags their JSON fence `pivan-questionnaire`, not only `json`, and the clarification guidance now asks for a `json` fence.
  - Technical: session questionnaire parser accepts the protocol name as a fence language; payload/type validation unchanged; clarification prompt example and parser/UI regression tests updated.
  - Risk/Migration: none; source-only change, no installed-app change.
