---
task: T2613
category: Fixed
release_note_required: true
---

- T2613 — A worker that has died now says **ended** and its card offers **Resume task** straight away, without closing its tab first. Resuming again with the ended tab still open no longer offers Resume for the running worker.
