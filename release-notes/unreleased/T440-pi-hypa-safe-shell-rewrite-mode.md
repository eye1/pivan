---
task: T440
pr: pending
category: Fixed
release_note_required: true
---
- T440 — Made the experimental Pi Hypa setting launch new GUI Pi sessions in safe tools mode so multiline shell/heredoc prompts are no longer exposed to Hypa's unsafe normal-shell rewrite path.
  - Technical: the runtime package is still attached without global installs or Pi settings mutation, but GUI-launched Hypa sessions now set `HYPA_PI_MODE=replace` and describe the compatibility tradeoff in App Settings.
  - Risk/Migration: Hypa-enabled GUI sessions use Hypa tool replacements instead of Pi builtin shell/file tools; disable the setting to use the plain Pi builtin tools.
