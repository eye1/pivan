---
task: T0905
pr: 110
category: Fixed
release_note_required: true
---

- T0905 / PR #110 — The scaffold-creation test no longer replaces your remembered workspace with a deleted temporary folder, preventing that source of reselection on the next app launch after local validation/build work.
  - Technical: The fixture now isolates HOME; a subprocess regression checks that valid, malformed, and absent caller selections remain unchanged while real selection persistence still runs inside the fixture.
  - Risk/Migration: Update the source checkout used for validation. Installing an app alone does not update old test code or recover a selection already overwritten; reconnect your correct workspace once if affected. This fixes the confirmed validation-induced overwrite, not every possible installer-related failure. No state migration or permission changes.
- Startup setup and About diagnostics show the saved workspace file path and distinguish missing files, access/read errors, malformed JSON, and invalid selections. Copyable first-read evidence remains available if a later read succeeds.
  - Technical: Diagnostics are process-local, exclude raw file contents, and do not change selection, legacy recovery, reset, or readiness policy.
  - Risk/Migration: Diagnostic text contains local paths; review it before sharing.
