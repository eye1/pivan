# 0005. Invariants behind each `unsafe` block

## Context

The backend calls libc, kernel and Objective-C interfaces directly: descriptor-relative file access, advisory locks, process signals, the macOS file watcher, descriptor limits, the footprint probe and the AppKit/WebKit bridges in `src-tauri/src/*.m`. Each `unsafe` block rests on a small invariant that the compiler cannot check, and source code carries no comments ([ADR 0001](0001-no-code-comments.md)).

## Decision

Every production `unsafe` block relies on the invariant stated here for its call. Similar calls share one invariant, grouped by pattern; Code location lists, per file, the names called inside its `unsafe` blocks.

- **Path and descriptor-relative file calls** (`openat`, `mkdirat`, `unlinkat`, `renameat`, `renameatx_np`, `renameat2`, `fstatat`, `access`):
  - The caller holds each directory `File` through the call. A path passed with `AT_FDCWD` is absolute, so the current directory is not consulted.
  - Every name or path is a `CString` or `c"…"` literal that outlives the call, so the pointer is valid and NUL-terminated.
  - Flags and modes are plain integers; `openat` ignores its mode argument unless `O_CREAT` is set.
  - `fstatat` writes a complete `stat` into a `MaybeUninit` buffer, and `assume_init` is reached only after it returned 0.
- **Descriptor ownership** (`from_raw_fd`, `fcntl` with `F_DUPFD_CLOEXEC`, `dup`, `fdopendir`, `close`, `closedir`, `dirfd`):
  - `File::from_raw_fd` or `OwnedFd::from_raw_fd` runs only after the call that created the descriptor (`openat`, `kqueue`, a duplication) returned a non-negative value, so a fresh descriptor is owned exactly once.
  - Duplication keeps the original open; the watcher's duplicate also moves above the low descriptor range, and dropping the original releases the low one.
  - `fdopendir` always takes a duplicate, never the descriptor of the `File` it came from. If it fails, `close` releases the duplicate; if it succeeds, the stream owns it and only `closedir` releases it, once.
  - `dirfd` borrows the descriptor of a stream that the caller still holds, and the result is used only while that stream is alive.
- **Directory reading** (`readdir`, `__error`, `__errno_location`, `*errno`, `from_ptr`):
  - A stream is read only through its owner. The wrapper holds a raw `DIR` pointer, which makes it neither `Send` nor `Sync`, so one thread uses it.
  - `__error` (macOS) and `__errno_location` (Linux) return the calling thread's `errno`. It is set to 0 before `readdir`, so a null entry is told apart from an error.
  - An entry's `d_name` is NUL-terminated and is used or copied before the next `readdir` or `closedir` on that stream.
- **Advisory locks** (`flock`, `fcntl` with `F_SETLK`/`F_GETLK`):
  - `flock` takes the descriptor of a `File` borrowed for the call. Without an explicit unlock, the lock lasts until the last descriptor for the open file description closes, including copies inherited by a child before `exec`. `MutationGuard::drop` unlocks its own still-open file so such copies do not extend a mutation's lock. `InheritedLease::unlock` explicitly releases a lease designed to cross `exec`.
  - A record lock passes a pointer to a `libc::flock` value that is zero-initialized, which is a valid value of that C struct, and then filled in. `F_GETLK` writes into the same value.
- **Inherited lock descriptors** (`fcntl` inside `Command::pre_exec`):
  - The closure runs in the forked child before `exec`. It only calls `fcntl` and reads `errno` through `io::Error::last_os_error`, which allocates nothing, so it is async-signal-safe.
  - The descriptors belong to lock files that the parent keeps open until the spawn returns: the worker ownership map only grows and lives with the session, and a task-start lease holds its `File`.
- **Thread priority** (`pthread_set_qos_class_self_np`): takes only integers, changes only the calling thread, which Pivan spawned for the cost update, and its result is checked.
- **Process identity** (`getuid`, `geteuid`, `getppid`): these take no arguments and cannot fail.
- **Signals** (`kill`): the call takes only integers, so it cannot break memory safety; what must hold is its target.
  - Children signalled as a group are spawned with `process_group(0)`, so the negative ID names the child's own group. The Pi worker's ID is the PID of the child that its session started.
  - A signal sent before the child is reaped reaches only that group or process, because the unreaped child keeps the ID reserved.
  - Signals can follow a reap by `try_wait` or `wait`: in `app_operations.rs` after the output wait, in `diagnostic_probe.rs` and `git_ops/comparison.rs` on final cleanup, and in `pi_rpc_ops/live_process.rs` if its loop reaps the worker between session removal and signalling. A surviving group member still reserves the group ID; with none left, those calls rely on the ID not having been reused in that short interval.
- **User records** (`getpwuid`, `from_ptr`): Pivan ships for macOS, where `getpwuid` returns thread-specific storage. The result and `pw_dir` are checked for null, and the string is copied into an owned path before the block ends and before any other passwd call on that thread. No other Rust code in the app or its locked dependencies calls the non-reentrant passwd functions.
- **Raw memory** (`zeroed`, `null`, `null_mut`, `assume_init`): `zeroed` creates only C structs (`kevent`, `rlimit`, `flock`) whose all-zero value is valid. Null pointers are passed only where the C interface accepts null.
- **kqueue creation and `kevent` use**:
  - `kqueue()` returns a fresh descriptor that is owned exactly once.
  - A `kevent` value is a C value whose fields are all initialized before use.
  - Registration passes live descriptors and initialized arrays with exact lengths. `EV_RECEIPT` returns an individual registration result, not events.
  - Waiting uses an initialized output array, a live kqueue and a valid timeout (null for blocking).
- **Resource limits** (`file_watcher/scoped/descriptor_capacity.rs`):
  - Queries pass valid initialized output pointers and are read-only.
  - A `sysctl` query with a constant NUL-terminated name and a null new value never mutates a system-wide limit.
  - Raising `RLIMIT_NOFILE` raises only this process's soft limit, within its unchanged hard limit and the read-only kernel ceiling.
- **Footprint probe** (`memory_footprint.rs`): both pipe descriptors are owned by the live child invocation, and flavor 0 writes exactly the `repr(C)` public v0 structure.
- **Native bridge declarations** (`extern "C"` blocks, `set_dev_dock_badge`, `set_app_dock_icon_from_png`, `pivan_lifecycle_os_version`, `pivan_lifecycle_observe`, `pivan_connection_observe`, `pivan_connection_fixture_wake`, `pivan_quit_install`, `pivan_web_inspector`):
  - Each Rust declaration matches the C signature of the function that `build.rs` compiles from `src-tauri/src/*.m`; Rust `bool` matches C `bool`.
  - AppKit calls run on the main thread: from Tauri's setup hook, from `run_on_main_thread` or inside `with_webview`. `pivan_web_inspector` borrows `webview.inner()` with `__bridge`, never takes ownership, refuses a null view or a non-main thread, and only sets and reads the public `inspectable` property.
  - Callbacks are `extern "C"` function items with static lifetime. Registration happens once (`Once`, `OnceLock`), and the C side keeps its observer tokens in statics. A panic in a callback aborts rather than unwinding into C.
  - The dock icon bytes are `include_bytes!` data, so the `NSData` that borrows them without copying never outlives them.
- **Provider host lookup** (`pivan_connection_resolve`): Rust holds a NUL-terminated `CString` for the whole call. The native resolver runs off the main thread; only synchronous result processing uses the stack-owned `bool` callback context, and the query is deallocated before returning.
- **WebKit snapshot** (`pivan_webkit_snapshot`, `into_raw`, `from_raw`, `*context`, `from_raw_parts`, `from_ptr`):
  - `webview.inner()` is the live `WKWebView` for the duration of the `with_webview` closure, and the C side checks its class. The crop rectangle is read before the call returns.
  - The boxed reply sender is handed to C once. C calls `complete` at most once, always before `dispose`, and calls `dispose` exactly once when its reply object is released. `complete` only borrows the sender; `dispose` reclaims the box.
  - The error string and PNG buffer are valid only during `complete`, which copies them before returning. A non-null error is a NUL-terminated UTF-8 string, and bytes are read only when non-null with a non-zero length.
- **Tests** that set a limit do so in an isolated child process, leaving host and global limits unchanged.

`scripts/check-rust-backend-guardrails.py` (`check_unsafe_invariants`) enforces Code location: it fails when production Rust calls a name inside an `unsafe` block that is not listed for that file, when a listed file or name no longer occurs, and on any other `unsafe` form. A name is the last identifier before `(`, including turbofish calls; method calls after `.` and the constructors `Some`, `Ok` and `Err` are not names. A block that calls nothing lists what it dereferences (`*errno`), and an `unsafe extern "C"` block lists `extern "C"`. The word `unsafe` in strings, comments and test-only code does not count.

## Consequences

- A new `unsafe` call, or the same call in another file, needs its pattern above and its Code location entry in the same change, or CI fails.
- Safe helpers inside a block (`null`, `from`, `new`) are listed too; shrinking the block removes them from the list.
- Reviewing an `unsafe` change means checking that the invariant above still holds, not rereading each call site. The check proves only that a reason is recorded; review proves that it is right.
- Unsafe call records do not grant an exception to the independent [locking boundary check](../git-workflows.md#locking-boundary-check).

## Notification and keep-awake FFI

The setup hook registers a process-lifetime C callback once on the main thread.
The posting worker keeps the title, body and optional target C strings live for the
call; Objective-C copies them to `NSString`s before any asynchronous use. The
optional target is null only for a notification with no navigation destination. The click callback borrows the
non-null, NUL-terminated UTF-8 argument only while decoding the owned target.
Window operations are dispatched to the main thread. No callback borrows the
posting worker's stack.

The idle-sleep assertion shim uses the SDK's `IOPMAssertionID` (`u32`) and
`IOReturn` (`i32`) ABI. Creation writes to a live, initialized stack slot for the
synchronous call. The single native owner retains the returned ID only on success;
release uses only that owned ID and clears it on success. A drop may retry a failed
release. macOS also discards assertions on process exit.

The macOS SDK declares `clock_gettime_nsec_np(clockid_t)` returning `uint64_t`.
Pivan passes only the valid `CLOCK_MONOTONIC_RAW` value; there are no pointers
or mutable state across the call. This clock advances
while asleep and is used only for notice recency. The hold and release deadlines
remain on Rust's `Instant`.

The lid shim in `keep_awake/lid.c` takes and returns only integers and C `bool`.
`pivan_set_lid_sleep_disabled` writes one scalar over a root-domain connection
that it opens on first use and keeps until the process exits, as the physical test
did. Only one thread in each process calls it: the keep-awake controller in Pivan
and the event server in the helper. `pivan_power_source` only reads. `pivan_lid_watch` runs only in the
helper process, on its main thread, and returns only if the run loop stops. Its
callback is an `extern "C"` function item with static lifetime that only sends
on a channel or starts the command reader, so it may be called from the run loop
or a dispatch queue. The kernel does not clear the switch when a process exits, so
clearing is always explicit.

The Pi exit observer registers `NOTE_EXIT` for its own child before the reader
can reap it, then only waits. It neither signals nor reaps by PID.

## Code location

- `src-tauri/src/app_operations.rs` — `kill`
- `src-tauri/src/app_paths.rs` — `from`, `from_ptr`, `getpwuid`, `getuid`
- `src-tauri/src/bundled_skills/diagnostic.rs` — `from_raw_fd`, `mkdirat`, `openat`, `renameat`, `unlinkat`
- `src-tauri/src/bundled_skills/retention.rs` — `from_raw_fd`, `openat`, `renameat2`, `renameatx_np`, `unlinkat`
- `src-tauri/src/claude_code_subscription.rs` — `access`
- `src-tauri/src/diagnostic_probe.rs` — `kill`
- `src-tauri/src/file_watcher/scoped.rs` — `fcntl`, `from_raw_fd`, `kevent`, `kqueue`, `null`, `zeroed`
- `src-tauri/src/file_watcher/scoped/descriptor_capacity.rs` — `getrlimit`, `null_mut`, `setrlimit`, `sysctlbyname`, `zeroed`
- `src-tauri/src/file_watcher/startup_capacity_tests.rs`
- `src-tauri/src/git_ops/comparison.rs` — `kill`
- `src-tauri/src/git_ops/mutation_lock.rs` — `geteuid`
- `src-tauri/src/git_ops/repo_scan.rs` — `geteuid`
- `src-tauri/src/lib.rs` — `set_app_dock_icon_from_png`, `set_dev_dock_badge`
- `src-tauri/src/lifecycle_diagnostics.rs` — `pivan_lifecycle_observe`, `pivan_lifecycle_os_version`
- `src-tauri/src/managed_git_tools.rs` — `getuid`
- `src-tauri/src/keep_awake/macos.rs` — `clock_gettime_nsec_np`, `pivan_acquire_idle_sleep_assertion`, `pivan_lid_watch`, `pivan_power_source`, `pivan_release_idle_sleep_assertion`, `pivan_set_lid_sleep_disabled`
- `src-tauri/src/memory_footprint.rs` — `fcntl`, `proc_pid_rusage`, `extern "C"`
- `src-tauri/src/needs_you/macos.rs` — `from_ptr`, `pivan_needs_you_install`, `pivan_needs_you_post`
- `src-tauri/src/pi_attachments/temp_storage.rs` — `from_raw_fd`, `geteuid`, `mkdirat`, `openat`, `unlinkat`
- `src-tauri/src/pi_live/connection_recovery.rs` — `pivan_connection_fixture_wake`, `pivan_connection_observe`
- `src-tauri/src/pi_live/connection_recovery/connectivity.rs` — `pivan_connection_resolve`
- `src-tauri/src/pi_rpc_ops/live_process.rs` — `kill`
- `src-tauri/src/pi_rpc_ops/task_sessions/daily_cost.rs` — `pthread_set_qos_class_self_np`
- `src-tauri/src/pi_rpc_ops/worker_exit.rs` — `from_raw_fd`, `kevent`, `kqueue`, `null`, `null_mut`, `zeroed`
- `src-tauri/src/quit_confirmation.rs` — `pivan_quit_install`
- `src-tauri/src/screenshot_ops/native.rs` — `from_ptr`, `from_raw`, `from_raw_parts`, `into_raw`, `new`, `pivan_webkit_snapshot`, `*context`, `extern "C"`
- `src-tauri/src/single_instance.rs` — `fcntl`, `from_raw_fd`, `getppid`, `getuid`, `openat`, `zeroed`
- `src-tauri/src/storage_usage/scan.rs` — `__errno_location`, `__error`, `assume_init`, `close`, `closedir`, `fcntl`, `fdopendir`, `from_ptr`, `from_raw_fd`, `fstatat`, `openat`, `readdir`, `*errno`
- `src-tauri/src/storage_usage/scan/incremental.rs` — `dirfd`
- `src-tauri/src/storage_usage/scan/incremental/roots.rs` — `from_raw_fd`, `openat`
- `src-tauri/src/storage_usage/scan/incremental/roots/cache.rs` — `from_raw_fd`, `mkdirat`, `openat`, `renameat`, `unlinkat`
- `src-tauri/src/storage_usage/scan/incremental/roots/shallow.rs` — `dirfd`
- `src-tauri/src/storage_usage/scan/system_temp.rs` — `getuid`
- `src-tauri/src/task_created/notification.rs` — `from_raw_fd`, `kevent`, `kqueue`, `null`, `null_mut`, `zeroed`
- `src-tauri/src/task_resource_fence.rs` — `from_raw_fd`, `mkdirat`, `openat`, `renameat`, `unlinkat`
- `src-tauri/src/task_start/retention.rs` — `from_raw_fd`, `openat`
- `src-tauri/src/workspace_ops/setup.rs` — `from_raw_fd`, `mkdirat`, `openat`
- `src-tauri/src/workspace_ops/dropped_entries.rs` — `renameat2`, `renameatx_np`
- `src-tauri/src/workspace_ops/log_tail.rs` — `from_raw_fd`, `openat`
- `src-tauri/src/workspace_ops/screenshots.rs` — `close`, `closedir`, `dup`, `fdopendir`, `from_ptr`, `from_raw_fd`, `openat`, `readdir`
- `src-tauri/src/workspace_ops/storage_change.rs` — `from_raw_fd`, `geteuid`, `openat`
- `src-tauri/src/workspace_ops/template_repair/files.rs` — `from_raw_fd`, `openat`
- `src-tauri/src/web_inspector_ops.rs` — `pivan_web_inspector`, `extern "C"`
- `src-tauri/src/writer_lock.rs` — `fcntl`, `flock`, `last_os_error`
- `src-tauri/src/workspace_ops/storage_change/inventory.rs` — `__errno_location`, `__error`, `assume_init`, `close`, `closedir`, `fcntl`, `fdopendir`, `from_ptr`, `from_raw_fd`, `fstatat`, `openat`, `readdir`, `*errno`
- `scripts/check-rust-backend-guardrails.py` — `check_unsafe_invariants`
