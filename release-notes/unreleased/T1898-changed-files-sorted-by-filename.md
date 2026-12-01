---
task: T1898
pr: pending
category: Changed
release_note_required: true
---

- T1898 — Changed-file lists in Git now sort A–Z by filename, so names are easier to scan. Cockpit Git's Uncommitted list is one combined list across staged, unstaged and new files with status labels kept, and Committed is sorted the same way. The Sidebar's Changed and New files sections are each sorted A–Z. Sorting ignores case and orders numbers naturally, such as file2 before file10.
  - Technical: Shared pure `changedFileOrder` comparator (filename, then folder, then scope and path) used by `groupRows` in Cockpit Git and `DiffRepoGroup`; presentation-only, no native or data-shape change.
  - Risk/Migration: none. Initial-file default, Show more and arrow navigation follow the sorted order.
