---
task: T302
pr: 169
category: Changed
release_note_required: true
---
- T302 — First-run setup now explains GitHub SSH and macOS keychain access in plain language instead of showing raw SSH errors or unexplained keychain prompts.
  - The GitHub SSH check classifies precise states (key not authorized, network/timeout) with state-specific guidance and a relevant Copy fix; raw command output is tucked behind a collapsible "Raw command output" disclosure.
  - A new read-only "GitHub keychain access" card explains the `git-credential-osxkeychain` macOS prompt and that choosing "Always Allow" is safe.
  - Technical: setup prerequisite checks are hardened non-interactive (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`) and never read keychain secrets or perform network credential lookups.
  - Risk/Migration: none.
