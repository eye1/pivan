---
task: T1778
pr: pending
category: Changed
release_note_required: true
---

- T1778 — Pivan's documentation now includes its pitch deck, and the README and product overview use the same wording as the deck. The roles read "The model creates. The harness keeps order. You direct.", and the docs now explain why the model works more reliably inside Pivan and what changes for the person using it.
  - Technical: documentation only. Adds `docs/pitch/` (the deck as PDF, its HTML source and a short README) and links it from the README and the product overview. Rewords `README.md` and `docs/product-overview.md`; adds one sentence about clickable links to `docs/features.md`. The deck reuses the images in `docs/images/`.
  - Risk/Migration: none.
