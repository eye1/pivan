# Evidence — Git workflows (T0999 / T1264)

← [Git workflows (T0999 / T1264)](../git-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Protected evidence and change-impact probe

Baseline `a5b2a739`: seven required suites, 141 tests, passed before extraction.
The added connected refresh → selected diff → burst → transient failure/recovery
story passed against the original implementation before movement.

| Boundary                                                 | Real collaborators                                                                                                       | Replaced boundary / evidence limit                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `gitThunks.test.ts`                                      | Redux reducers, status/sync runtime, real failure policy, selected diff, diagnostics, pending-path and UI-intent anchors | Native services and time; not actual repository mutation proof                                |
| `taskGitInventory.test.tsx`                              | Both Details surfaces, production hook/thunk/store/inventory, workspace generation                                       | Native inventory IO; preserves clean/dirty/unavailable, PR and selection outcomes             |
| `gitWorkflowRuntime.test.ts`                             | Runtime and pure policy, deterministic scheduling, failure histories and narrow facts                                    | Native IO and clock only; no Redux or component-tree setup                                    |
| `fileWatcherListener.test.ts`, `usePiRpcEvents.test.tsx` | Existing event route/lifecycle and scheduler integration                                                                 | Existing outbound thunk/service seams retained; not relabelled as full native integration     |
| `serviceInvokeWrappers.test.ts`                          | Actual typed native wrappers and serialized arguments/errors                                                             | Tauri invoke only; exact `includeClean`, image/text, sync path and native error compatibility |
| `frontendFeatureBoundaries.test.ts`                      | Real ESLint config, ownership, dependency graph and accepted/rejected fixtures                                           | Synthetic imports, including type/re-export bypasses, no weakened rule                        |

All prior behavioral expectations remain. Mock path changes track the same relocated
thunk implementation rather than mocking only its new re-export facade. Outbound
capability lookup stays deferred until invocation, preserving existing partial-double
compatibility. Direct tests supplement, not replace, connected stories. Native
read-only disposable smoke separately checks HEAD/index/files and visible projections;
fake sync/commit failures never prove native repository integrity.

To change the transient-failure threshold/copy, start at the private pure policy and
the `syncRuntime.ts` capability contract; direct tests use explicit native results/facts
and clock. State/monitoring adapters matter only when the outward diagnostic shape
changes; connected outcome tests prove wiring. Scheduling has a separate direct clock seam.

Remaining T1003 edges enumerate RootState/hooks, monitoring/preference facts, formatting,
performance instrumentation, parser facade and platform/native/process adapters.
They are not inward dependencies and do not excuse new private feature imports.
