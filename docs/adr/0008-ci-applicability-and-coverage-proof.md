# 0008. CI applicability fails closed and never counts skips as passes

Related guide: [CI infrastructure](../ci-infrastructure.md).

## Context

Hosted CI runs only the jobs a change needs. Treating a skipped job or an unclassified path as green would let unchecked code merge.

## Decision

- `scripts/ci_path_classifier.py` decides which domains a change touches. Unknown discovery, unknown versions and unknown topologies fail the required lightweight job rather than emit a green classification that silently drops conditional note or ownership checks. Feature branches classify the whole branch delta. Main classifies everything since its last Required CI-green ancestor, so superseded runs can be cancelled without losing coverage; when that base cannot be proven, main runs every domain and the classification still succeeds.
- Hosted and local CI share the source classifier. The required hosted verdict expects actual success for every applicable job and accepts skips only for positively inactive groups.
- Checked merge reads fresh, exact-head provider results from trusted producers. Saved receipts and workflow fingerprints are not a substitute; current merge checks do not infer missing job coverage from old runs.

## Consequences

- Test reads of documentation or another domain's source are covered by the [test input registry and check](../ci-infrastructure.md#test-input-routing).

## Code location

- `scripts/ci_path_classifier.py`
- `scripts/required_ci.py`
- `tools/pivan-harness/runtime/agent/required_hosted_checks.py`
