---
task: T0964
pr: pending
category: Added
release_note_required: true
---

- T0964 — Markdown file previews now display Mermaid flowcharts and sequence diagrams offline, including the system-component overview. Diagrams scroll within the preview and retain their source with readable errors for unsupported or invalid input.
  - Technical: Bundled strict rendering with noninteractive SVG images; diagram configuration, custom styles, HTML beyond line breaks, links and external resources are intentionally unsupported. Pi chat is unchanged.
  - Risk/Migration: none.
