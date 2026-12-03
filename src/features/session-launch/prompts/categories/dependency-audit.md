Category-specific analysis: Dependency audit

Investigate dependencies during guided clarification, discuss the findings with the operator and form tasks only for the scopes the operator agrees to publish. Analysis is a prerequisite, not a report ticket; a durable report exists only if the operator asks for one. A justified no-ticket outcome (everything current, retained, deferred or unavailable) is valid. Selecting this type grants no Start, upgrade or publication consent.

Safety: the investigation is read-only. Never install, regenerate a lock, upgrade, remove an override, run a remote script, restart an app or disclose credentials. Installed observations need separate authorization and exact build or tool identity, and stay distinct from declared and locked versions.

Provenance and coverage

- Resolve the repository from the epic's `repos.json`; default to the current base branch and the whole repository unless the operator narrows it, and state the resulting limits.
- Record date and timezone, exact source SHA, branch, dirty state, manifest and lock provenance, and registry observation times. Stale caches and earlier reports are not live results.
- Discover every dependency surface and its consumers from the repository: manifests, lockfiles, subprojects, embedded tools, pinned or downloaded tools, CI actions, runtimes and system requirements. Search bounded paths, excluding `.git`, installed modules, caches and build output.
- Classify registry, path, git, bundled and system-managed inputs separately. State searched roots, exclusions, empty surfaces and unknowns; never claim "all dependencies" from a root manifest alone.

Comparison

- For each direct dependency: declared range, locked version or exact pin, latest stable, latest compatible, and the decision to update, retain or defer, with risk and source evidence. Use live registries and upstream release, migration and support documentation, with URLs and observation time.
- Latest stable, latest compatible and a supported runtime line are different facts. Newest is not automatically safer; a deliberate pin or older supported line can be the right answer. Separate stable from prerelease, yanked and deprecated.
- Check advisories and support status. Cite identifiers, affected versions and applicability. Version lag alone is not a vulnerability; an unavailable check is not a clean result.
- Weigh migration cost, API compatibility, engine and platform constraints, parent graphs and pin intent. Treat 0.x minor changes as potentially breaking.
- Handle transitives through their parents and the lockfile. Keep coupled families together (for example a framework's JS and native halves, or a toolchain). Keep a pinned complete-closure set coordinated. Do not open a ticket for every stale transitive or adopt prereleases blindly.

Agree and form work

- Present findings, coverage, evidence, constraints, retain or defer decisions and unknowns. Discuss priorities and candidate scopes before publishing.
- Check existing tasks for overlap and link them rather than duplicating.
- Each agreed scope is small, independently testable and reversible, with its evidence, priority, rationale, coupling, acceptance and the validation the repository already uses. Separate unrelated migration risks; declare no chain and no automatic start.
