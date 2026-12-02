# 0008. CI applicability fails closed and never counts skips as passes

Related guide: [CI infrastructure](../ci-infrastructure.md).

## Context

Hosted CI runs only the jobs a change needs, and merge and cleanup decisions rely on proof that the required checks actually covered the change. Treating a skipped job or an unclassified path as green would let unchecked code merge.

## Decision

- `scripts/ci_path_classifier.py` decides which domains a change touches. Unknown discovery, unknown versions and unknown topologies fail the required lightweight job rather than emit a green classification that silently drops conditional note or ownership checks. Feature branches classify the whole branch delta; only main uses the pushed range.
- The classifier is shared by hosted CI and local CI through an inert immutable-tree interface. No repository code is fetched or executed to prove an exception. The harness ships a byte-identical packaged copy, and a test asserts the copies match.
- Coverage proof binds applicability to reviewed source by Git blob identity, including every command, conditional expression, dependency and the fail-closed policy. A skipped or unexpanded job is never read as a pass: a cancelled or failed unexpanded matrix slot requires real children from both domains.
- Equal input trees prove only source, config and dependency applicability, never revision inclusion or pass, and can let a net-unchanged input inherit a prior actual pass. Same trees need no classifier run, because empty classifier input means failed discovery, not a positive unchanged-input witness.
- Alarm settlement is history: it binds provider, workflow, revision and attempt chronology, keeps raw skipped jobs and adverse receipts, and never manufactures passing jobs. `createdAt` is provider creation order, not completion order, and same-run attempts are refused because v1 observations cannot attest the older attempt.

## Consequences

- Changing the workflow or classifier requires updating the reviewed bindings and the packaged copy together.
- A check that is skipped by design needs an explicit rule in the classifier, not an assumption.

## Code location

- `scripts/ci_path_classifier.py`
- `tools/pivan-harness/runtime/agent/ci_path_classifier.py`
- `tools/pivan-harness/runtime/agent/incremental_ci_coverage.py`
- `tools/pivan-harness/runtime/agent/rh-kanban-remote-ci.py`
