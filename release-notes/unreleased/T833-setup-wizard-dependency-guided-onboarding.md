---
task: T833
pr: pending
category: Changed
release_note_required: true
---
- T833 — Made first-run setup dependency-guided so Git/GitHub access and a supported Python are resolved before workspace actions, with clearer GitHub CLI fallbacks and a Pi login CTA when model/provider readiness is missing.
  - Technical: Adds Python 3.9+ prerequisite policy, bounded clone diagnostics, and setup-wizard gating/tests.
  - Risk/Migration: Operators with only Python 3.8 must install or expose a newer Python before selecting or cloning a workspace in setup.
