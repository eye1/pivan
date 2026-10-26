---
task: T1424
pr: pending
category: Fixed
release_note_required: true
---

- T1424 — Restore private Git operation diagnostics in existing workspaces whose shared diagnostic namespace is safely owned but 0755, without changing local-CI history or parent permissions.
  - Technical: Canonical lookup and doctor explain bounded storage failure categories and recovery steps, including failures before store creation. Native operation IDs explicitly remain attempted, unverified references until read back; Git streams, exit behavior and lock ownership are unchanged.
  - Risk/Migration: No permission migration or automatic stale-lock cleanup. The original recurring lock creator remains unresolved; disposable interruption evidence does not establish incident attribution or sync recovery. Compatible app/runtime adoption is separate from source delivery.
