# 0014. Durable files are replaced atomically

## Context

Readers and concurrent writers must never see a half-written file, and a crash must not corrupt saved state.

## Decision

- `atomic_file` keeps the old file visible until a complete replacement is flushed and renamed over it. It stages a unique private file in the existing parent directory. For a new file that needs its original umask-filtered mode, it stages inside a private subdirectory of that parent. On failure it removes the temporary file and leaves the target unchanged. It takes no lock; callers that need compare-and-save keep their own revision check.
- The managed Git and `gh` store follows the same rule with atomic bounded snapshots, serial transactions and lifetime writer leases: `fsync(snapshot)`, replace, `fsync(directory)`. A filesystem that does not support directory `fsync` is a durability limitation, not a Git execution failure. Access is descriptor-relative below a private no-follow store. Same-UID malicious code is not a security boundary, and no filesystem lock controls Git.
- Exclusive publication avoids a macOS race observed when concurrent `openat(O_CREAT|O_NOFOLLOW)` calls on the shared lock return `ENOENT`.
- Git and `gh` policy and read-only selection are shared by native code, the installer and child processes. Only explicit installer code publishes managed source records. Runtime discovery never invokes Homebrew, profiles, authentication or repair, and shared Homebrew kegs are not private runtimes and stay installed and compatible.

## Consequences

- Writers of durable state replace files atomically, not in place. The [Python harness AST guard](../../tools/pivan-harness/tests/test_atomic_durable_writes.py) directs writers to `write_atomic`. The [Rust backend guard](../../scripts/check-rust-backend-guardrails.py) checks spelled `fs::write`, `File::create` and `.truncate(true)` calls in production code without tracing imports or aliases. It directs writers to `atomic_file::replace` or `replace_with_mode`. The [reasoned exceptions](../../scripts/rust_atomic_writes.py) apply to individual calls; remove an exception when its call is gone.

## Code location

- `src-tauri/src/atomic_file.rs` — `replace`, `replace_with_mode`, `replace_preserving_mode`
- `scripts/rust_atomic_writes.py` — `check`
- `scripts/check-rust-backend-guardrails.py`
- `tools/pivan-harness/managed_tools.py`
- `tools/pivan-harness/runtime/agent/atomic_write.py` — `write_atomic`
