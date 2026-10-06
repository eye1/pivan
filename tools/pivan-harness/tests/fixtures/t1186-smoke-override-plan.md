← [checklist](checklist.md) · [tech-spec](tech-spec.md) · [trace](trace.md)

# Plan — Rename Cockpit Smoke Screenshots tab to Smoke

## Constraints and explicit operator override

E0005 normally requires dev-app smoke with inspected screenshots for visual changes. The operator explicitly says “avoid any heavy CI, skip smoke. This is trivial change”; this ticket records that scoped Pivan-process override: no app launch, smoke/capture, full local CI, broad suites, Rust/Tauri build or extra hosted workflow dispatch/rerun for this label-only batch. Use the lightweight final check set in the technical packet instead.

Normal push-triggered hosted CI may still run; do not suppress it, change workflows, bypass protected required checks, ignore known failures or claim skipped work passed. If installed tooling refuses the documented exception, report the exact limitation rather than patching tooling or inventing evidence. Any saved human gates remain binding. Implementation uses a `pivan` task worktree and PR targeting `main`.
