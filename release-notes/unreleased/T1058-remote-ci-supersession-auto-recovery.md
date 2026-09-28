---
task: T1058
pr: pending
category: Fixed
release_note_required: true
---

- T1058 — Proven replacement CI no longer leaves obsolete cancellations as the current failure; pending replacements remain pending and independent failures still block delivery.
  - Eligible CI-stopped tasks can continue in their original session or resume its exact history under a separate native grant, exclusive worker admission and retained recovery budget. Stop, questions, saved human gates and uncertain delivery still prevent automatic replay.
  - Risk/Migration: requires matching app and packaged helpers plus a fresh authorized task channel. Existing sessions are not upgraded or reopened by source delivery; informational notifications remain informational only.
