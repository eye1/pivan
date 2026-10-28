---
task: T1435
pr: pending
category: Changed
release_note_required: true
---

- T1435 — Refresh compatible rendering, React/Redux, native and Python test dependencies while retaining current runtime and toolchain lines.
  - Technical: Align the app and Monaco sanitizer pins, deliberately refresh the memory-analysis tool's exact serde pins, and retain a complete binary-wheel-only Python 3.12 test closure. Keep jest-dom on supported 6.9.1 and react-arborist on 3.5.0 rather than adopting incompatible minor updates.
  - Risk/Migration: No operator action; Tauri, bundled Pi, build-toolchain and breaking-major migrations remain separate.
