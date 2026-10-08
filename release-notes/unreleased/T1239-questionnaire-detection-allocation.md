---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Avoid unnecessary JSON decoding while detecting questionnaires in ordinary assistant history.
  - Technical: A conservative protocol-marker/escape preflight skips fence extraction and discarded JSON objects; inline, fenced, legacy and escaped questionnaires retain their behavior. No history truncation or new text cache.
  - Risk/Migration: none. This conditional allocation-cost reduction is not proof that the reported multi-GiB renderer growth or background termination is fixed.
