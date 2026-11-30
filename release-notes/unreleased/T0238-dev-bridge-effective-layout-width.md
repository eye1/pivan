---
task: T0238
pr: pending
category: Changed
release_note_required: true
---

- T0238 — Development bridge window-bounds results also report CSS viewport and layout widths, so smoke can tell whether a resize narrowed the app.
  - Technical: `get-window-bounds` and `set-window-bounds` add `layout` (`unit: css-px`, `viewportWidth`, `layoutWidth`, `devicePixelRatio`); native `bounds` is unchanged.
  - Risk/Migration: none; additive response fields.
