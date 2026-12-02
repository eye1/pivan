# 0004. File watching uses explicit, topology-only subscriptions

Related guide: [integration event sources](../integration-event-sources.md).

## Context

Recursive watching of a workspace is expensive and noisy. Git metadata, scratch trees and retained outputs must not wake unrelated work, and a watcher that reacts to its own reads can trigger itself without end.

## Decision

- Subscriptions are planned from explicit admitted paths. On macOS directory interest is a vnode, never an FSEvents ancestor and never notify's implicit recursive kqueue discovery. Other platforms use notify with the same explicit plan.
- Admission is positive. Scratch, retained outputs, legacy private backup configuration and Git metadata have separate owners and are rejected before any traversal or metadata read.
- Directory inodes needed to find narrow Git metadata are watched for topology only. They are not recursive roots and are not delivered as Git facts merely because their topology changed.
- Events carry topology facts only: no event-time `stat` through a removed or replaced alias, and no recursive admission. Reconciliation rescans only the touched Workspace subtrees; external Git locks never rescan all task artifacts.
- Capacity is budgeted before any descriptor is opened, from the unchanged hard and kernel ceilings, not the inherited soft limit (Finder commonly supplies 256). Impossible capacity fails explicitly rather than observing partially.
- A producer may rename or remove its temporary file after discovery; the parent vnode interest stays registered and its queued topology event reconciles the final state.
- Access events are ignored. Discovery itself opens watched directories, and feeding that back would self-trigger forever on inotify and publish false change hints.
- inotify drops a watch when Git deletes its last worktrees directory, so removing an already retired watch counts as success.
- The task-created hint source watches one private directory vnode, not a receipt reader or effect owner. Its own inventory reads generate inotify OPEN and CLOSE events, which must never fill its capacity or displace the single `MOVE_SELF` hint.

## Consequences

- Adding a watched location means adding it to the admission plan, not widening a recursive root.
- A watcher test must not rely on one specific write being delivered during backend startup.

## Code location

- `src-tauri/src/file_watcher/scoped.rs` — module, `add_shallow_topology_hints`, `vnode_floor`
- `src-tauri/src/file_watcher/scoped/descriptor_capacity.rs`
- `src-tauri/crates/pivan-domain/src/watching.rs` — `accepts_native_workspace_path`, `is_git_watch_container`
- `src-tauri/src/task_created/notification.rs`
