---
task: T2092
category: Fixed
release_note_required: true
---

- T2092 — The documented managed `npm run demo:scene -- --task-path …` command now runs in a fresh task scratch and writes its stills without a manual scratch allocation or move-aside.
  - Technical: `scripts/demo_scene.mjs` stages managed runs through the registered `disposable` category from `pivan-harness task-scratch path --category disposable --create` (the allocation the launchers use) and stops with a clear error before staging or launch if that allocation fails. Standalone `--scratch` mode is unchanged. Focused test in `src/__tests__/demoSceneScript.test.ts`.
  - Risk/Migration: none.
