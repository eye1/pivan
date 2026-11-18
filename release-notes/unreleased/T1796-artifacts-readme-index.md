---
task: T1796
pr: pending
category: Changed
release_note_required: true
---

- T1796 — A workspace can keep an index of its shared local tools and stored skills in `artifacts/README.md`. Sessions are now told to check it before installing a tool or library, and to record a shared resource there when they add one. Pivan does not create the file; the first session that needs it does.
  - Technical: guidance and documentation only. One table row and one bullet in the workspace scaffold `AGENTS.md`, and a new "Shared local resources" section in `docs/workspace-artifacts.md`. Nothing is added to the scaffold's files.
  - Risk/Migration: new workspaces get the changed `AGENTS.md` after a matching app update. Align an existing workspace `AGENTS.md` separately; until app and workspace match, the app reports a non-blocking workspace template drift warning.
