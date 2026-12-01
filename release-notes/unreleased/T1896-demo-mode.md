---
task: T1896
pr: pending
category: Added
release_note_required: true
---

- T1896 — Contributors can open the development app on fictional demo data with `npm run demo:open`, set up a scene through new `demo-*` bridge commands and capture it, without touching a real workspace.
  - Technical: frontend native calls now go through one transport seam; demo mode is development-only, fails closed for calls without a mock, and the production bundle is checked to contain none of it. See `docs/dev-bridge/demo-mode.md`.
  - Risk/Migration: none for ordinary runs; new code must import `invoke`/`listen`/`emit` from `src/services/nativeTransport.ts` (enforced by lint).
