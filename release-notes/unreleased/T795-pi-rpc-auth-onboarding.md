---
task: T795
pr: pending
category: Added
release_note_required: true
---
- T795 — Added in-app Pi `/login` and `/logout` onboarding so fresh Pivan sessions can discover provider sign-in, save API keys, and remove saved Pi credentials without using an external Terminal command.
  - Technical: The GUI routes login/logout slash commands through a secret-redacting Pi auth bridge backed by the bundled Pi provider metadata.
  - Risk/Migration: OAuth/browser flows depend on the provider flow exposed by Pi; environment variables and models.json provider configuration are intentionally unchanged by logout.
