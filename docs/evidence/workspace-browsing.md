# Evidence — Workspace browsing and watcher ownership

← [Workspace browsing and watcher ownership](../workspace-browsing.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Protected evidence

| Evidence                                | Real collaborators                                                                                                                                                          | Replaced boundary / limits                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `workspaceBrowserStory.test.ts`         | Production native wrappers, browsing/file-entry thunks, watcher composition/routes/queue, workspace/Sources/selection/editor reducers                                       | Only native invoke/listen and clock; file map is simulated, not disk proof                                                    |
| Story anchors                           | Expand/list → create → cancel delete, foreign checkout rejection, refresh without task/tab/session navigation, source churn isolation, stale listing after workspace switch | Pre-extraction anchors retained; post-disposal no-refresh assertion added only under explicit approval                        |
| Existing Sources/file-entry/thunk tests | Operations, state and error paths                                                                                                                                           | Service doubles; no native durable claim                                                                                      |
| Tree/search/retention regressions       | Controlled projection, stale search publication and workspace/runId lifetime                                                                                                | Existing view/environment/native doubles; not native input certification                                                      |
| `fileWatcherListener.test.ts`           | Real subscription adapter, queue, routing and app wiring                                                                                                                    | Outbound thunks/services and clock; protects backpressure and approved disposal/replacement/concurrent-start cases            |
| `workspaceWatcherContracts.test.ts`     | Direct queue/capability policies and production transport/listing adapters                                                                                                  | Clock/native transport only; exact event names, request payloads, rejection and partial registration cleanup                  |
| `frontendFeatureBoundaries.test.ts`     | Real ESLint config, resolved imports, ownership inventory and public graph                                                                                                  | Synthetic rejected/valid snippets; inward type/barrel checks, private imports, pure globals, relocated transport/event checks |

The pre-extraction specified baseline passed 94 tests/6 suites; the connected story
plus complementary tree/search/retention/file-entry/selection baseline passed 42/7.
Native smoke must separately compare disposable files before/after, prove unrelated
files intact and inspect both tree screenshots. Test doubles cannot substitute for
that evidence. Task state and the PR retain final commands, logs and actual outcomes.

## Change-impact probe

To add a refresh-route condition, start at the narrow pure route input/result; direct
route tests need only those literals. Timing changes belong to the clock-injected queue
and its direct tests; new outbound effects belong to the app composition, not domain or
transport. Refresh consumers use the public command API. Sources path matching has one
policy used by UI, thunks and reducer pruning. There is one transport seam and one
timing seam, not a general bus/DI layer.
