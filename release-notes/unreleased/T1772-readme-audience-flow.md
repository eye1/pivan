---
task: T1772
pr: pending
category: Changed
release_note_required: true
---

- T1772 — The README and product overview no longer say the task flow is fixed: it is a recommended default, each project can state its own rules, and the same structure carries work that isn't code. They address a wider audience, including small teams, people moving beyond vibe coding and new projects, and describe Pivan as a development environment built around agents. The README now shows the board with its agent sessions first.
  - Technical: documentation only, plus one test path. The "UI design and copy" guidance moves unchanged from `docs/product-overview.md` to the new `docs/ui-design-and-copy.md`; the three links to it and the owner path in `guidedCreateTaskPromptStructure.test.ts` follow.
  - Risk/Migration: links to `docs/product-overview.md#ui-design-and-copy` from outside this repository no longer resolve to that section.
