# 0016. Git scanning, staging and comparison choices

Related guide: [git workflows](../git-workflows.md).

## Context

Workspace Git inspection fans out across many repositories and must stay correct for fork-based pull requests and deleted files.

## Decision

- Repository scanning uses one thread pool of 8, created once and reused. Eight was benchmarked as the sweet spot for about 30 repositories; beyond that the gain plateaus because OS process spawning becomes the bottleneck.
- Missing paths from `git status --porcelain` are tracked or already-staged deletes. `git add -- <missing-file>` can fail with a pathspec error, so a deletion is staged with `git rm --cached --ignore-unmatch`. This also makes stale removed hook sentinel files non-fatal during native Pi Git sync.
- Legacy task worktrees stay discoverable for migration, but primary clones under `<workspace>/repos` are intentionally not scanned.
- Commit-associated pull requests include fork-to-upstream targets. Listing only the origin repository's base PRs would falsely confirm no-PR for a fork.

## Consequences

- A change to the pool size needs a new benchmark.

## Code location

- `src-tauri/src/git_ops/repo_scan.rs` — `git_scan_pool`
- `src-tauri/src/git_ops/comparison.rs`
