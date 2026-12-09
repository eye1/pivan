---
task: T2016
category: Fixed
release_note_required: true
---

- T2016 — A Create session that publishes several tickets now renames its Sidebar tab to the newest one each time, so the tab matches the Cockpit header. Names you set yourself are still never replaced.
  - Technical: when Pi applied an automatic name but the app could not confirm it (or, before T2013, a guard check failed right after the write), the next publication mistook that name for an operator rename. It then dropped tab-name ownership without telling you. Automatic naming now remembers the name it sent and accepts it on the next rename.
  - Risk/Migration: none.
