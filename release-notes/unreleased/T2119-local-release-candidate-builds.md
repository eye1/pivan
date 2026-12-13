---
task: T2119
category: Added
release_note_required: true
---

- T2119 — You can now get a signed local release candidate of current main (for example `0.5.17-rc.1`) to install and try before the next release. It opens in Installer for you; nothing is published, tagged or added to the release notes.
  - Technical: artifact verification accepts `x.y.z-rc.N`; when the unified PKG helper builds the app itself, it builds only the app bundle (no raw DMG or Finder step).
