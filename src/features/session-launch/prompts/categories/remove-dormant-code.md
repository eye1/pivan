Category-specific analysis: Remove dormant code

- Resolve the selected epic's repository from its `repos.json`. Before proposing scope, read `clean-code`, `delivery-engineering` and `pragmatic-engineering`, plus the repository's own dead-code, CI and ownership docs where they exist. Do not hard-code another repository's paths, tools or prior tickets.
- Discovery paths: apply each path that fits the repository, in the order the evidence suggests. They are a list, not a fixed sequence. A clean result on one path is not the end of the search; keep going with the others.
  1. Existing gates: run the repository's established dead-code gates (for example Knip, Vulture or compiler unused warnings) and review their allowlists for reviewed "known dead" debt entries.
  2. Larger units: consider whole features, tools, scripts, doc clusters and CI jobs, not only unused symbols. For each candidate, record:
     - its size and owning CI cost: workflows, steps, local-CI stages and tests that exist only for it;
     - its inbound references that are not from tests, docs or the item itself;
     - real usage evidence, such as task traces or session records that actually used it, separated from maintenance-only commits. Bulk mechanical commits (dependency refreshes, formatting, comment purges) make last-modified dates misleading.
  3. Retired-feature leftovers: list the features that were replaced, redesigned or removed, using their removal and redesign tasks and commits. Then look for what survived them:
     - service or object members with no production caller (tests do not count as consumers);
     - fields or types narrowed to one constant value;
     - settings or environment variables that are read but ignored;
     - unreachable UI branches;
     - compatibility paths for formats that no released version wrote;
     - one-time tombstone tests that only assert a deleted feature, symbol, prose or alias stays absent (distinct from permanent ongoing absence or security invariants; see `clean-code`).
- Prove dormancy from current consumers and real usage history, not from age or a hunch. If evidence is mixed, say so; an unproven candidate is not a removal target.
- Overlap: check prior removal tasks and open tasks that touch the candidates, and link existing owners rather than duplicating them.
- Ask, then create: present a short ranked list of candidates with their evidence, maintenance and CI cost, and what stays unchanged. Report which discovery paths ran and which were skipped, each with its reason. Separate offline removals (tools, tests, CI, docs) from removals users will notice. Ask the operator for the removal scope, including any adjacent known-dead allowlist items.
- Then create one actionable, revertible removal ticket for the agreed scope. Its packet:
  - lists the exact targets to delete;
  - lists consumers to unwrap and the boundaries that stay;
  - covers de-enrolment from CI, gates, scripts and docs, and deletes obsolete tests without adding one-time tombstone assertions for removed items;
  - sets smoke for adjacent behaviour that must keep working;
  - adds a release note when users will see a change.
- If nothing is worth removing, report the bounded findings and create no ticket; never fabricate a quota-driven removal.
- Analysis deletes nothing, and choosing this type grants no Start, deletion, release or deploy authority.
