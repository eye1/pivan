---
name: Full release of Pivan
description: Form a full-release task using the current Pivan release runbook and epic policy.
---

Read this epic's `repos.json` to resolve the Pivan source repository. Read this epic's
`epic.md` release policy and the source repository's `docs/release-notes.md`,
including **Release/version cut runbook**, before forming the task contract.
Those documents own the current procedure, commands, signing pins and gates;
do not copy old commands, certificate hashes or version numbers into this preset.

Clarify the intended version, release scope, source provenance, publication target
and desired release outcome. Distinguish a routine version/notes-only cut from
implementation changes, which must satisfy their ordinary development workflow
first. Check bounded duplicate/overlap evidence before creating another ticket.

For a requested full release, make the task cover the current runbook end to end:
readiness and exact source provenance; reviewed version/notes PR and ordinary
checked merge; build and signing; artifact verification; publication and remote
verification; cleanup and evidence-backed lifecycle close when authorized. Keep
selected HITL gates, publication authority, failed-check/guardrail stops and
protected-branch protections explicit. Never invent an exception from this preset.

Preserve the runbook's pinned app-signing contract and package/publication checks.
Do not install, launch, quit or restart the operator app, or open the installer;
use the canonical artifact-only release smoke. Installation requires a separate
explicit operator request. PR publication may precede hosted completion, but all
applicable required hosted checks must actually succeed on the exact current
release PR head before merge. Missing/unknown scope refuses; post-merge main
monitoring remains task-linked asynchronous hygiene, never missing-as-success.

Selecting this template is task-formation guidance only, not release execution
consent. Preserve the common guided clarification, canonical task publication,
technical-spec applicability and independently captured autostart contract. Do not
perform a release during clarification; later execution must follow the created
task's explicit scope, active run contract and current canonical policy.
