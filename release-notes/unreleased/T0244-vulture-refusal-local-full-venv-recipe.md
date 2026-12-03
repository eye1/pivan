---
task: T0244
category: Internal
release_note_required: true
---

- T0244 — The Python dead-code check's missing-Vulture refusal now names both requirement files, the `PIVAN_HARNESS_PYTHON` plus `env -u BASH_ENV` selection and the development recipe, so a fresh checkout can repair its environment from the message alone.
