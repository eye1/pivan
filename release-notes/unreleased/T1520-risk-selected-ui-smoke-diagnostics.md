---
task: T1520
pr: pending
category: Added
release_note_required: true
---

- T1520 — Development smoke can now observe bounded animation-frame progress, document visibility and focus against an exact app/workspace identity without driving the UI. Updated smoke recipes select quiet versus explicitly authorized presented runs by risk and distinguish DOM screenshots from live/native evidence.
  - Technical: `get-rendering-status` is development-only, with input/deadline/concurrency bounds and teardown cleanup. Native WebKit snapshot replacement is deferred; capture remains labeled `self-dom`.
  - Risk/Migration: no production capture-only widening, presentation-default change, new permissions or installed-app effects.
