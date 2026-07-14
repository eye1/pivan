---
task: T555
pr: pending
category: Changed
release_note_required: true
---
- T555 — Pivan now owns, tests, and installs the complete workspace harness toolchain behind the versioned `pivan-harness` CLI, so fresh and upgraded workspaces no longer carry executable `scripts/` implementations.
  - Technical: the unified PKG installs collision-checked `/usr/local/bin/pivan-harness` and versioned diagnostics backed by `/usr/local/share/pivan-harness`; portable tests run in Pivan CI on Linux with macOS Bash 3.2 coverage.
  - Risk/Migration: publish and install-verify this compatible PKG before merging the paired `km-repo-tasks` script-removal PR; rollback requires a compatible previous PKG/workspace commit pair.
