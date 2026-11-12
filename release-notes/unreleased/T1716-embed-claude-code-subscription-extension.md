---
task: T1716
pr: pending
category: Added
release_note_required: true
---

- T1716 — Opt into the bundled experimental Claude Code subscription provider from App Settings, with persistent app-wide choice, CLI-presence guidance and explicit Recheck. Changes apply to future Pi processes only; Pi retains conversations, tools and approvals.
  - Technical: Pins the Pi maintainers' extension without enabling arbitrary extension discovery or copying CLI credentials; disabled is the default. Login remains CLI-owned.
  - Risk/Migration: Experimental access, subscription quota and billing may change. Enabled discovery may send upstream telemetry, preserving privacy opt-outs; usage credits remain rejected unless explicitly enabled in the environment. See the Settings warning and integration documentation.
