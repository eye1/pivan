---
task: T1899
pr: pending
category: Fixed
release_note_required: true
---

- T1899 — Claude Code sessions now retry automatically when the Claude Code CLI is killed by a signal (for example `exited from signal SIGTRAP`), instead of stopping until you send another prompt. A user abort is still never retried.
  - Technical: the checked bundle correction words the error as `terminated by signal <SIG>`, which Pi's built-in auto-retry recognizes (3 retries by default). Non-zero exit codes are unchanged.
