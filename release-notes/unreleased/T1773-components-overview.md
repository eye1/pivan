---
task: T1773
pr: pending
category: Changed
release_note_required: true
---

- T1773 — The components overview now opens with a simpler diagram of how Pivan's parts fit together, a plain description of each part and a short list of what leaves your Mac. The same diagram appears in the product overview. The README's documentation table is split into "Using Pivan" and "Working on Pivan".
  - Technical: documentation only, plus one test. The agent and contributor contract in `docs/components-overview.md` is kept below a new heading with its anchors unchanged; statements about unattended merge, the workspace sync default and the delivery commands are corrected to match the CLI and operations references. `mermaidRenderer.integration.test.ts` reads the new labels and checks that the two diagram copies are identical.
  - Risk/Migration: none.
