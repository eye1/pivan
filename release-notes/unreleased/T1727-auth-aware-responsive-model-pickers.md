---
task: T1727
pr: pending
category: Fixed
release_note_required: true
---

- T1727 — Model pickers distinguish Claude Code subscription routes, direct OAuth and unknown credentials while retaining technical model IDs. New AI Session stays usable as choices prepare in the background, with shared warm reuse and independent provider results. Explicit selections survive refresh; unavailable choices remain visible rather than silently reverting to defaults.
  - Risk/Migration: No credential, default, billing-policy or installed-app migration. Catalog presentation is not authentication or launch authorization.
