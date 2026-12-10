---
task: T2041
category: Changed
release_note_required: true
---

- T2041 — `pivan-harness models` now prints a compact list of `provider/id` refs, with thinking levels only for models that report them.
  - Technical: `models` is a list of ref strings and `thinkingLevels` maps refs to levels; the per-model `provider`, `id`, `ref` and `reasoning` fields are gone.
  - Risk/Migration: callers reading `models[].ref` must read the strings directly.
