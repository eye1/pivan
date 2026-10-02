---
task: T1125
pr: pending
category: Changed
release_note_required: true
---

- T1125 — New task lifecycle records have a durable `state/` home and narrow automatic workspace Git backup, without committing unrelated files or staged work.
  - Technical: Delivery facts, close operations and closure receipts share compatible Python/native layout lookup; coherent task snapshots use writer leases and exact-path commits.
  - Risk/Migration: Adopt the app and helpers together. Legacy root-only sets keep their layout; only an explicitly reviewed inactive closed task can migrate unchanged records. Mixed/unsafe/interrupted sets refuse. Source delivery does not install the app or migrate live tasks; Git history is not portable execution authority.
