---
task: T0250
category: Fixed
release_note_required: true
---

- T0250 — Checkout-local Python helpers and fixture launchers now run when the Pivan checkout path contains spaces, such as the app-managed `Application Support` location, instead of failing with `bad interpreter`.
  - Technical: Generated executables launch the selected interpreter through a `/bin/sh` `exec` with shell-quoted paths rather than a `sys.executable` shebang; argv, stdin, exit status and signals are unchanged.
  - Risk/Migration: none.
