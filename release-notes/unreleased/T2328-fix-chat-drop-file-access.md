---
task: T2328
category: Fixed
release_note_required: true
---

- T2328 — Dropping files into AI chat now opens regular files beneath symlinked or traverse-only parent folders and shows clear macOS Files and Folders access guidance when folder permission is denied instead of blaming image attachment storage.
  - Technical: Decouples dropped-file source opening and refusal classification from image temp-storage helpers while preserving final-target `O_NOFOLLOW`, inode verification, and `TempImageRoot` directory hardening.
  - Risk/Migration: none; macOS bundle permissions and `Info.plist` usage descriptions remain unchanged.
