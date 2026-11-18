# Evidence — Cockpit projections and artifact workflows

← [Cockpit projections and artifact workflows](../cockpit-projections.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Protected evidence boundaries

- Baseline on `20da3996`: seven required suites, 149 tests, passed before edits.
- Two new connected activation-lifetime regressions failed on unchanged production;
  operator approved only the late-origin rejection correction. Original expectations
  were not changed; the 36-test thunk suite passes with the guard.
- `CockpitWorkflowStory.test.tsx` passed before extraction and remains connected to
  production assignment/artifact thunks, parsers, Redux reducers/selectors, read-only
  rendering and AI/diff inspection. It protects task switch with a late old read,
  missing Tech Spec, malformed/unstructured fallback, unchanged navigation, foreign
  AI pin and kept-mounted disclosure identity. Only file/RPC service edges and the
  native Session portal are replaced. It is not native execution/disk-write proof.
- Existing Cockpit/inspection/selector/parser/session and watcher regressions remain;
  test import/mock paths move with their owners, not expectations or discovery rules.
- `cockpitWorkflows.test.ts` directly exercises real workflows/projections with small
  external read/fact doubles: missing/error content, out-of-order reads, removed
  sessions, changed tasks, unrelated notifications, explicit/watcher context, origin
  invalidation and effect failures. These complement the connected story.
- `serviceInvokeWrappers.test.ts` verifies actual file adapter serialization plus
  empty/Unicode/malformed content and missing/permission rejection compatibility.
  Invoke is replaced; this is not native filesystem proof.
- `frontendFeatureBoundaries.test.ts` runs the real ESLint config's negative and valid
  controls for inward imports, type/barrel escapes, public renderers, private commands,
  effect globals, raw transport and facts-only external composition. Existing A13–A17
  routes follow moved files; no rules, tests or thresholds are excluded.
- Final isolated app smoke supplies native read/watcher and on-disk integrity evidence,
  with explicit real-versus-fixture limits recorded in the task/PR. Screenshots prove
  visible state, not assignment atomicity or backend authority.

## Representative change-impact probe

Probe, not an added feature: explain adding one artifact projection and its missing
state without changing shared parsing or native IO.

Before: read the mixed `harnessThunks` load/refresh operations, sessions reducer fields,
Cockpit selectors, TaskCockpitPane parsing/tab setup and artifact renderers. Receipt,
planning-cost, naming and tab-refresh details obscure artifact ordering. Test setup
needs a full store even for read ordering or fallback policy.

After: start at `artifactReads` for the explicit read/fallback/publication contract and
`domain/artifactProjection` for render-ready tabs/progress/absence. Inspect the small
capability mapping and existing state fields only for a genuinely new persisted fact.
Existing parsers and the shared renderer remain single-owned; no unrelated receipt,
name, cost, Pi ingestion or Git implementation must change. Direct tests use a small
session snapshot/read double; the connected story still tests the real adapter and UI.
The number of fields needed for a genuinely new artifact is not magically eliminated,
and this change makes no line-count or performance claim. The benefit is local policy
reasoning and independently reproducible concurrency evidence, not relocation alone.
