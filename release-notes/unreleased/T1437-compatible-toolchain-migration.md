---
task: T1437
pr: pending
category: Changed
release_note_required: true
---

- T1437 — Refresh the frontend build and test toolchain while retaining the supported Node 22 runtime and existing browser baseline.
  - Technical: Vite 8.3.5, React plugin 6.1.2, Vitest/coverage-v8 5.0.5, TypeScript 6.0.3 and Node 22 typings; preserve strict typed tests, isolated Node/DOM projects, shard enrollment and explicit mock lifecycle.
  - Risk/Migration: TypeScript 7 remains deferred until the stable lint parser supports it; jsdom and jest-dom stay on their existing major lines. No application data migration or operator-app install is included.
