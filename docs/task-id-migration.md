# Four-digit task identity

Canonical task IDs are ASCII **T0001–T9999**. Explicit `T001`, `T0000`, `T10000`, Unicode digits and trailing junk are invalid. Bare numeric selectors may normalize to four digits; explicit legacy IDs never do. Allocation preserves gaps, uses the greatest existing number and fails without mutation after T9999. Mixed or malformed workspaces produce diagnostics rather than silently omitting tasks.

Upgrade the app, packaged harness and scaffold together. The harness ships `runtime/task-identity-protocol.json`; native Pi startup refuses a mismatched runtime before spawning a writer. `pivan-harness doctor --json` reports `taskIdDigits` and protocol availability. Contributor use requires the matching runtime **and CLI entrypoint**; a runtime override alone does not upgrade an old installed launcher.

## Retained evidence

The workspace's one-time conversion records `.pivan/task-id-associations.json`:

```json
{
  "schemaVersion": 1,
  "paths": {
    "epics/E0001-example/T001-example": "epics/E0001-example/T0001-example"
  }
}
```

Readers validate the exact numeric/epic/slug bijection and real destination. Receipts retain their original publication path **paired with its original Git commit**, while projecting canonical task facts. Resumed-session inference and hygiene may consult these associations; original Pi JSONL, session names, recorded branches/worktrees, external URLs and historical artifact names remain unchanged. Source setup reuses recorded branches rather than inventing renamed worktrees.

Keep this association file tracked as static, permanent migration evidence; any maintenance uses reviewed Git changes, not automatic operational sync. Do not delete it with task scratch or ignore `.pivan/` wholesale. Neighboring [local launch/recovery state](task-successors.md#local-state-and-git) is retained on disk but excluded from Git.

These associations preserve evidence; they do not make legacy IDs valid selectors. New task, PR-asset and release-note writers require four digits.
