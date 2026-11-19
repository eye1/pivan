# Evidence — Pi RPC, File Watcher, and Native Git Event Sources

← [Pi RPC, File Watcher, and Native Git Event Sources](../integration-event-sources.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Test coverage

| Layer                                | Test file                                                                    | Coverage                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Pi RPC frontend event handling       | `src/__tests__/usePiRpcEvents.test.tsx`                                      | Pi session event routing plus native cockpit turn start/idle/cleanup.                                 |
| Cockpit task activation/file refresh | `src/__tests__/harnessThunks.test.ts`                                        | Pi RPC-only `.lock` activation and file-watcher cockpit refresh.                                      |
| Frontend session activity            | `src/__tests__/sessionActivity.test.ts`                                      | Turn/edit activity reducer model.                                                                     |
| Rust Pi RPC integration              | `src-tauri/src/pi_rpc_ops.rs` tests                                          | RPC event mapping, edit/write diff capture, command translation.                                      |
| Production admission                 | `src-tauri/src/single_instance.rs`, `src-tauri/src/single_instance/tests.rs` | One production runtime per user; process lifetime/restart/unsafe-inode and dev-isolation regressions. |
