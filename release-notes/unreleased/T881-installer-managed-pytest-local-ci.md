---
task: T881
pr: pending
category: Fixed
release_note_required: true
---

- T881 — Installer upgrades and repairs now provide isolated, pinned pytest with managed Python 3.12, and Pivan-launched local CI consistently uses that interpreter without per-task package setup.
  - Technical: both installer paths stage and verify a private venv before atomically switching the stable Python wrapper; healthy repairs avoid downloads and validation never installs dependencies.
  - Risk/Migration: requires a later released installer upgrade/repair and PyPI access when provisioning. System/Homebrew base packages remain unchanged; prior runtime generations are retained for in-flight callers. This source change does not publish an installer or repair an existing host installation.
