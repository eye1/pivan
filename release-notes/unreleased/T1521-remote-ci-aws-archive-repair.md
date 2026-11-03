---
task: T1521
pr: pending
category: Fixed
release_note_required: true
---

- T1521 — Restore Linux CI dependency setup for AWS-hosted runners using Ubuntu's us-east-1 regional archive.
  - Technical: Recognize the exact official archive host while retaining signed-source checks, bounded acquisition and the existing official fallback.
  - Risk/Migration: No local or installed-app changes; unknown mirrors still fail closed.
