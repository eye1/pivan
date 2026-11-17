---
task: T1785
pr: pending
category: Changed
release_note_required: true
---

- T1785 — The README, the product overview and the pitch deck now say that Pivan has no model lock-in: it works with the providers the Pi runtime supports, with an API key or a subscription where the provider allows it, and the model can be chosen for each session.
  - Technical: documentation only. Adds the "Bring your own model" theme to `README.md` and `docs/product-overview.md`; replaces `docs/pitch/deck.html` and `docs/pitch/pivan-pitch.pdf` (18 slides, new slide 14); `docs/pitch/README.md` says eighteen.
  - Risk/Migration: none.
