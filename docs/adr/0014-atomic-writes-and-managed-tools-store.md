# 0014. Durable files are replaced atomically

## Context

Readers and concurrent writers must never see a half-written file, and a crash must not corrupt saved state.

## Decision

- `atomic_file` replaces a file so a reader sees either the old or the new complete content: a private, uniquely named temporary file in the same directory is flushed to disk and renamed over the target. On failure the temporary file is removed and the target is unchanged. The parent must already exist. It takes no lock; callers that need compare-and-save keep their own revision check.
- The managed Git and `gh` store follows the same rule with atomic bounded snapshots, serial transactions and lifetime writer leases: `fsync(snapshot)`, replace, `fsync(directory)`. A filesystem that does not support directory `fsync` is a durability limitation, not a Git execution failure. Access is descriptor-relative below a private no-follow store. Same-UID malicious code is not a security boundary, and no filesystem lock controls Git.
- Exclusive publication avoids a macOS race observed when concurrent `openat(O_CREAT|O_NOFOLLOW)` calls on the shared lock return `ENOENT`.
- Git and `gh` policy and read-only selection are shared by native code, the installer and child processes. Only explicit installer code publishes managed source records. Runtime discovery never invokes Homebrew, profiles, authentication or repair, and shared Homebrew kegs are not private runtimes and stay installed and compatible.

## Consequences

- Writers of durable state replace files atomically, not in place. The [Python harness AST guard](../../tools/pivan-harness/tests/test_atomic_durable_writes.py) checks for in-place write calls and directs writers to `write_atomic`.

## Code location

- `src-tauri/src/atomic_file.rs`
- `tools/pivan-harness/managed_tools.py`
- `tools/pivan-harness/runtime/agent/atomic_write.py` — `write_atomic`
