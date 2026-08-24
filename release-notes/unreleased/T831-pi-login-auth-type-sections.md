---
task: T831
pr: pending
category: Changed
release_note_required: true
---
- T831 — Split Pi login choices into subscription/account sign-in and API-key sections so operators can choose the credential path before starting login.
  - Technical: derives the sections from Pi auth method metadata without provider allowlists or credential reads.
  - Risk/Migration: none.
