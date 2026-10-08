---
task: T1258
pr: pending
category: Changed
release_note_required: true
---

- T1258 — Narrow macOS file observation to Workspace artifacts and live Git metadata, keeping automatic Git/Diff/task-detail updates while Sources remains manual.
  - Technical: Explicit vnode subscriptions exclude scratch/build/source descendants and Git objects; consumer changes retain Workspace registrations. Open Workspace scratch files retain exact-file freshness without following source aliases.
  - Risk/Migration: Native observation uses a descriptor per admitted file/directory and reports setup failures without changing system limits. This change does not establish a cause or fix for earlier fseventsd daemon incidents. Runtime adoption requires a separately authorized app update; no install/release is included.
