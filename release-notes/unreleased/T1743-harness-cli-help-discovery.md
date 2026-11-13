---
task: T1743
pr: pending
category: Changed
release_note_required: true
---

- T1743 — `pivan-harness help <command>` now shows that command's help, and a mistyped command prints a short "did you mean" suggestion instead of repeating the whole catalog.
  - Technical: `help doctor|run|version|help|app` print short usage without a workspace; other names delegate to `<command> --help` with unchanged admission. Unknown commands still exit 1. Catalog column alignment and the CLI doc's operational file manifest (now all 39 commands) were corrected.
  - Risk/Migration: scripts that parsed the full catalog from unknown-command stderr will now see a three-line message.
