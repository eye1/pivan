---
task: T2034
category: Changed
release_note_required: true
---

- T2034 — Pivan.app now ships its own Node.js (22.24.0, Apple Silicon) and always runs bundled Pi on it, so AI sessions work without installing Node. The installer no longer installs or checks Node, and About lists Node under Pivan-provided.
  - Technical: Node is downloaded at build time with a pinned SHA-256, signed with the app using only the `allow-jit` entitlement, and listed in the third-party notices; the app grows by about 110 MB. Node security updates now ship through Pivan releases.
