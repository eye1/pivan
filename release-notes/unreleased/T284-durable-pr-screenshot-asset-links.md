---
task: T284
pr: 149
category: Fixed
release_note_required: true
---
- T284 / PR #149 — Fixed PR smoke screenshot asset guidance so future screenshot evidence uses durable authenticated GitHub file links instead of private raw feature-branch URLs that break after merge cleanup.
  - Technical: `scripts/pr_smoke_assets.sh` now prints `github.com/.../blob/main/.github/pr-assets/...` Markdown plus a source-branch preview link, and the PR/Kanban helper guidance documents that public raw inline rendering is not required.
  - Risk/Migration: none.
