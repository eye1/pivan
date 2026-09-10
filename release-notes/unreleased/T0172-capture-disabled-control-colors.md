---
task: T0172
pr: pending
category: Fixed
release_note_required: true
---

- T0172 — In-app screenshots now capture pending/disabled controls whose browser colors use in-gamut CSS sRGB notation, without changing the live controls or requiring Screen Recording permission.
  - Technical: Color compatibility is confined to the screenshot clone; unrelated unsupported rendering and PNG write errors remain failures. Failed rendering also removes its capture iframe.
  - Risk/Migration: none. Other modern color spaces are not newly supported.
