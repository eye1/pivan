---
task: T2194
category: Removed
release_note_required: true
---

- T2194 — Pivan's documentation no longer includes a pitch deck. The four diagrams drawn from it stay published in the README and the product overview.
  - Technical: removed `docs/pitch/` (the PDF, the HTML slides and their README); moved the diagram source to `docs/images/visuals.html` with the render commands in its header comment; dropped the deck link from the product overview and reworded the image rules in the dev-bridge guide.
  - Risk/Migration: none.
