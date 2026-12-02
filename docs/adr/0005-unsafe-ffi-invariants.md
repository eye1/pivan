# 0005. Invariants behind each `unsafe` block

## Context

The macOS file watcher, descriptor limits, task-created notifier and memory footprint probe call libc and kernel interfaces directly. Each `unsafe` block rests on a small invariant that the compiler cannot check.

## Decision

Every `unsafe` block relies on the invariant stated here for its call. A new `unsafe` block must add its invariant to this record in the same change.

- **kqueue creation and `kevent` use** (`file_watcher/scoped.rs`, `task_created/notification.rs`):
  - `kqueue()` returns a fresh descriptor that is owned exactly once.
  - A `kevent` value is a C value whose fields are all initialized before use.
  - Registration passes live descriptors and initialized arrays with exact lengths. `EV_RECEIPT` returns an individual registration result, not events.
  - Waiting passes an initialized output array, a valid kqueue descriptor and a valid timeout.
- **Descriptor duplication** duplicates the live file with close-on-exec. Ownership transfers once, and dropping the original releases its low descriptor.
- **Resource limits** (`file_watcher/scoped/descriptor_capacity.rs`):
  - Queries pass valid initialized output pointers and are read-only.
  - A `sysctl` query with a constant NUL-terminated name and a null new value never mutates a system-wide limit.
  - Raising `RLIMIT_NOFILE` raises only this process's soft limit, within its unchanged hard limit and the read-only kernel ceiling.
- **Footprint probe** (`memory_footprint.rs`): both pipe descriptors are owned by the live child invocation, and flavor 0 writes exactly the `repr(C)` public v0 structure.
- **Tests** that set a limit do so in an isolated child process, leaving host and global limits unchanged.

## Consequences

- Reviewing an `unsafe` change means checking the invariant above still holds, not rereading each call site.

## Code location

- `src-tauri/src/file_watcher/scoped.rs`
- `src-tauri/src/file_watcher/scoped/descriptor_capacity.rs`
- `src-tauri/src/file_watcher/startup_capacity_tests.rs`
- `src-tauri/src/task_created/notification.rs`
- `src-tauri/src/memory_footprint.rs`
