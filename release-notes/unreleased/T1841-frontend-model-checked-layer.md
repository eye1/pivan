---
task: T1841
pr: pending
category: Internal
release_note_required: true
---

- T1841 — Frontend `model/` folders are now a checked layer: runtime imports are limited to the feature's own domain/model and shared pure logic, and browser/process globals are rejected (the clock stays allowed). Two single-function layer folders were folded into the responsibility they serve, and the contributor guide now says a feature only needs the layers it has real logic for.
  - Technical: `tooling/frontend-boundaries.mjs` and `eslint.config.mjs` register `model`; `kanbanHandoffPrompts`, `aiToolGroup` and `diagnosticExport` (now `copyDiagnosticText`) moved without changing exports or behavior.
  - Risk/Migration: none for users; open branches importing the three moved files need their paths updated.
