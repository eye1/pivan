# Checklist Schema v1

The canonical, packaged [checklist schema](../tools/pivan-harness/references/checklist-schema.md)
owns section order, status/creator metadata, blockers, nested phase work, cancellation
and validation rules. The GUI parser and `pivan-harness checklist verify` implement
that contract; use `pivan-harness docs path checklist-schema.md` for the installed copy.

## Progress and compatibility

Authors maintain status and work items, not Progress metadata or milestone weights.
Percentages derive from eligible checkbox leaves in the first `## Phases`: `[x]`/`[X]`
complete, `[ ]` pending, `[-]` item-only cancellation with independent descendants.
Parent/group rows, cancelled leaves, other sections and fenced examples are excluded.
Round to nearest integer, ties up; zero eligible leaves yields 0%. Done overrides to
100%, Cancelled to 0%, without falsifying raw counts. Rounded 100% is not permission
to close; readiness and evidence gates remain independent.

Legacy Progress fields are tolerated but ignored. Readers/verification do not write;
sync regenerates summaries without modifying checklists, creation omits the field,
and finalization changes authorized status without writing a percentage.

Do not remove live metadata while old installed readers/writers are active. Obtain
explicit installation approval, verify compatible app/helper behavior on disposable
fixtures, then review and apply the [bounded migration](checklist-progress-migration.md).
Preserve historical prose and independently authored contracts.
