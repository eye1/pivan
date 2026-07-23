---
task: T706
pr: pending
category: Changed
release_note_required: true
---
- T706 — The installer and prerequisite setup no longer install or update a system/global Pi CLI. GUI RPC uses the bundled pinned Pi by default and does not require a system Pi install.
  - Technical: removed `npm install @earendil-works/pi-coding-agent` and `/usr/local/bin/pi` wrapper writes from `pivan_prereq_setup.sh`; preserved read-only system Pi detection and `PIVAN_PI_RPC_SOURCE=system` override; updated setup wizard copy, postinstall messaging, and docs.
  - Risk/Migration: operators who relied on the installer to make the terminal `pi` command available should install it manually with `curl -fsSL https://pi.dev/install.sh | sh`. Existing `/usr/local/bin/pi` installations are left untouched.
