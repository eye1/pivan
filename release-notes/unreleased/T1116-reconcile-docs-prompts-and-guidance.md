---
task: T1116
pr: pending
category: Fixed
release_note_required: true
---

- T1116 — Reconciled task guidance and shortened generated prompts and required reading without changing runtime behavior or safety gates.
  - Technical: Current metadata, script-owned evidence, spec-aware execution packets and post-close source cleanup now agree across prompts, shared guidance and reference docs; flaky tests require deterministic repair and ordinary hosted CI remains asynchronous.
  - Risk/Migration: Source delivery does not install or upgrade running sessions, migrate tasks, or authorize release/install/restart. Selected-workspace alignment is separately reviewed.
