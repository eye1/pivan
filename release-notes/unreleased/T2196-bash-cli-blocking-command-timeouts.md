---
task: T2196
category: Changed
release_note_required: true
---

- T2196 — `bash-cli` now tells agents to bound commands that may block — macOS preview converters such as `qlmanage`, `sips`, `textutil` and `osascript` among them — so a single stuck call no longer blocks the session until the operator aborts it.