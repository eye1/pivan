---
task: T1048
pr: pending
category: Fixed
release_note_required: true
---

- T1048 — A compatible live task worker can continue after explicit operator gate resolution in its conversation, without another Resume click or a duplicate worker.
  - Technical: Native message provenance, fresh task/run/session ownership and serialized persistence protect the distinct continuation request; ordinary checkpoints remain unable to resume themselves.
  - Risk/Migration: Saved gates and failed-check protections remain. Requires coordinated app/runtime adoption and a fresh bound session; source delivery does not upgrade existing live channels or authorize an app restart.
