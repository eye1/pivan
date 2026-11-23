<a id="frontend-public-contracts-t1019"></a>

# Frontend public contracts

The checked [ownership inventory](../tooling/frontend-ownership.json) admits named
public modules, not whole directories. Private ownership derives from declared
feature folders, but that does not grant foreign access. Public means a **foreign production consumer needs
access**, not that every exported symbol is an ideal independent API. Owning-feature
imports and direct tests do not require public permission. The inventory suite
rejects unused public modules and unused feature dependency admissions; real ESLint
fixtures reject retired paths through values, types, re-exports, import types, lazy
imports and normalized extension/index spellings. Runtime cycles, inward purity,
complete file ownership and typed test discovery remain separately checked.

## Current public surface

`tooling/frontend-ownership.json` lists every admitted public module and feature
dependency; `frontendFeatureBoundaries.test.ts` requires each admitted module to have
a foreign production consumer and each declared feature edge to match actual resolved
imports. The Kanban Start gesture is exposed to the app only through the pure type
module `features/kanban/domain/startIntent.ts` (Start gates, model/thinking overrides,
GUI navigation options), not through scheduler implementation.

## Change-impact probes and costs

Moved to [evidence](evidence/frontend-public-contracts.md#change-impact-probes-and-costs).

## Reassessment

Ownership migration and inward import enforcement are complete within the checked
browser inventory, not a proof of whole-program purity. Application/domain policy
has useful framework-independent seams; UI/state remain deliberately React/Redux.
Kanban RPC envelope isolation survives. Public cohesion improves through actual
permission removal and a narrower Start contract, not through reduced path counts
or a promised maturity percentage. Static module admission is not symbol-level access
control: retained slices, selectors, shell context and legacy prompt compatibility
remain broad. Root inferred state types can be cyclic while the runtime graph is
acyclic. Native durability/admission, provider execution and timing are not proven by
frontend doubles. No performance, framework-independence or numerical maturity score
is claimed. Rollback is a source revert/compatible forward fix; no persisted migration.

## Retained module consumers and rationale

Each public module's foreign consumers are its actual TypeScript-resolved production
imports (including type edges), checked against the inventory by the boundaries test;
read the inventory and the importing files rather than a copied table. A module may
serve both UI and type consumers; tests alone never justify admission. Static module
admission is not symbol-level access control: retained slices, selectors, shell
context and legacy prompt compatibility stay broad.
