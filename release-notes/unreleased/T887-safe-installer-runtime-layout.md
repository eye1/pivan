---
task: T887
pr: pending
category: Fixed
release_note_required: true
---

- T887 — Install Pivan without changing user-managed `/usr/local/share` permissions: Python/pytest, harness code and prerequisite inputs now use the validated `/Library/Pivan` layout.
  - Technical: Both installers validate destinations before payload extraction and provision from package-archive inputs; unsafe legacy code is never used for privileged migration.
  - Risk/Migration: Requires a future released unified installer upgrade of app, launcher and runtime. Old shared-tree files remain untouched; the support prerequisite PKG or an app-only rebuild does not migrate older app/launcher versions. No release or host repair is included in this source change.
