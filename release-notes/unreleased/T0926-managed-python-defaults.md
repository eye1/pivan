---
task: T0926
pr: pending
category: Fixed
release_note_required: true
---

- T0926 — New Pivan sessions default `python3` to managed Python while preserving explicit project environments. Owned launcher, bridge, capture and native Git/gh helpers no longer drift to ambient Python; runtime and bridge JSON failures return actionable errors instead of silent fallback or false success.
  - Risk/Migration: Receive packaged changes through a later installer upgrade and start a new session. Missing managed Python requires installer repair; Continue anyway still permits non-Python work and explicit project interpreters. Standalone source contributors retain supported PATH Python.
