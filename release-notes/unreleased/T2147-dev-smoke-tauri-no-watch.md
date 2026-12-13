---
task: T2147
category: Internal
release_note_required: true
---

- T2147 — Disposable dev-smoke launches no longer rebuild or restart the Rust app when `src-tauri` files change, cutting CPU and file-event load when several validations run in parallel.
  - Technical: smoke `start`, `relaunch` and `demo-open` run `tauri dev --no-watch`; direct `./launch-dev.sh` keeps the watch unless `PIVAN_DEV_NO_WATCH=1` is set.
  - Risk/Migration: a Rust change during smoke needs a stop and relaunch; frontend hot reload is unchanged.
